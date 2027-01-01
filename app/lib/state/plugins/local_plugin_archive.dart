import 'dart:convert';
import 'dart:io';
import 'dart:isolate';

import 'package:archive/archive_io.dart';

import '../../share_code/guest_fs.dart';
import 'local_plugin_gzip.dart';

enum LocalPluginArchiveProblem implements Exception {
  invalid,
  invalidTar,
  unsafePath,
  manifest,
  missingBundle,
  tooLarge,
}

/// The phone's copy of an npm tarball. pnpm records its location as a file
/// dependency, so the copy must survive both cache eviction and engine restarts.
class LocalPluginArchive {
  LocalPluginArchive._(this._dir, this.spec, this.name, this.version);

  static const _root = '${GuestFs.dshHome}/profiles/web/.dsh-go-imports';
  static const _archiveLimit = 64 * 1024 * 1024;
  static const _tarLimit = 128 * 1024 * 1024;
  static const _manifestLimit = 1024 * 1024;
  static final _name = RegExp(r'^(?:@[a-z0-9._~-]+/)?[a-z0-9_~][a-z0-9._~-]*$');
  static final _version = RegExp(
    r'^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$',
  );

  final Directory _dir;
  final String spec;
  final String name;
  final String version;

  // Android direct launch sees the physical rootfs, unlike PRoot/tawcroot.
  String specFor({required bool direct}) =>
      direct ? '${_dir.path}/package.tgz' : spec;

  static Future<LocalPluginArchive> stage(File source, GuestFs guest) async {
    final length = await source.length();
    if (length > _archiveLimit) throw LocalPluginArchiveProblem.tooLarge;
    final root = await guest.dir(_root).create(recursive: true);
    final dir = await root.createTemp('import-');
    final path = '${dir.path}/package.tgz';
    try {
      // Validate the same snapshot the engine will install, not the picker path.
      await source.openRead(0, length).pipe(File(path).openWrite());
      final manifest = await Isolate.run(() => _readManifest(path));
      return LocalPluginArchive._(
        dir,
        '$_root/${dir.uri.pathSegments.where((s) => s.isNotEmpty).last}/package.tgz',
        manifest.name,
        manifest.version,
      );
    } on Object {
      await _discard(dir);
      rethrow;
    }
  }

  static ({String name, String version}) _readManifest(String path) {
    final tar = File('$path.tar');
    final normalized = File('$path.normalized.tar');
    final packed = File('$path.normalized.tgz');
    var formatProblem = LocalPluginArchiveProblem.invalid;
    try {
      final bool gzipCanonical;
      final compressed = InputFileStream(path);
      try {
        final output = OutputFileStream(tar.path);
        try {
          gzipCanonical = decodeLocalPluginGzip(
            compressed,
            output,
            maxOutputSize: _tarLimit,
          );
        } finally {
          output.closeSync();
        }
      } finally {
        compressed.closeSync();
      }

      formatProblem = LocalPluginArchiveProblem.invalidTar;
      Map<String, dynamic>? manifest;
      String? manifestPath;
      final paths = <String>[];
      var canonical = true;
      String entryPath(ArchiveFile entry) {
        var name = entry.name;
        if (name.startsWith('/') ||
            name.contains(r'\') ||
            name.contains('\u0000') ||
            entry.isSymbolicLink) {
          throw LocalPluginArchiveProblem.unsafePath;
        }
        while (name.startsWith('./')) {
          name = name.substring(2);
        }
        if ((name.isEmpty || name == '.') && !entry.isFile) return '';
        // Android ignores empty path segments. Normalize them in the staged
        // copy, while refusing absolute paths and traversal before extraction.
        final parts = name.split('/').where((part) => part.isNotEmpty).toList();
        if (parts.isEmpty || parts.any((part) => part == '.' || part == '..')) {
          throw LocalPluginArchiveProblem.unsafePath;
        }
        return parts.join('/');
      }

      final input = InputFileStream(tar.path);
      try {
        TarDecoder().decodeStream(
          input,
          verify: true,
          keepEntries: false,
          callback: (entry) {
            if (paths.length >= 10000) throw LocalPluginArchiveProblem.tooLarge;
            final name = entryPath(entry);
            if (name.isEmpty) {
              canonical = false;
              return;
            }
            paths.add(name);
            canonical =
                canonical && (entry.name == name || entry.name == '$name/');
            final parts = name.split('/');
            if (parts.last != 'package.json' || parts.length > 2) return;
            if (manifestPath != null) {
              final depth = manifestPath!.split('/').length;
              if (depth < parts.length) return;
              if (depth == parts.length) {
                throw LocalPluginArchiveProblem.manifest;
              }
            }
            if (!entry.isFile || entry.size < 1) {
              throw LocalPluginArchiveProblem.manifest;
            }
            if (entry.size > _manifestLimit) {
              throw LocalPluginArchiveProblem.tooLarge;
            }
            dynamic value;
            try {
              value = jsonDecode(
                utf8.decode(entry.content).replaceFirst(RegExp(r'^\uFEFF'), ''),
              );
            } on FormatException {
              throw LocalPluginArchiveProblem.manifest;
            }
            if (value is! Map<String, dynamic>) {
              throw LocalPluginArchiveProblem.manifest;
            }
            manifest = value;
            manifestPath = name;
          },
        );
      } finally {
        input.closeSync();
      }
      final name = manifest?['name'];
      final version = manifest?['version'];
      final dsh = manifest?['dsh'];
      if (name is! String ||
          name.length > 214 ||
          !_name.hasMatch(name) ||
          version is! String ||
          version.length > 256 ||
          !_version.hasMatch(version)) {
        throw LocalPluginArchiveProblem.manifest;
      }
      if (dsh is! Map || dsh['bundle'] is! Map) {
        throw LocalPluginArchiveProblem.missingBundle;
      }
      final slash = manifestPath!.lastIndexOf('/');
      final root = slash < 0 ? '' : manifestPath!.substring(0, slash + 1);
      if (paths.any(
        (name) =>
            root.isNotEmpty &&
            name != root.substring(0, root.length - 1) &&
            !name.startsWith(root),
      )) {
        throw LocalPluginArchiveProblem.manifest;
      }
      if (!canonical || root != 'package/') {
        // Only rewrite our staged snapshot. The selected source is never changed.
        final source = InputFileStream(tar.path);
        final output = OutputFileStream(normalized.path);
        try {
          final encoder = TarEncoder()..start(output);
          TarDecoder().decodeStream(
            source,
            verify: true,
            keepEntries: false,
            callback: (entry) {
              final name = entryPath(entry);
              if (name.isEmpty ||
                  (root.isNotEmpty &&
                      name == root.substring(0, root.length - 1))) {
                return;
              }
              entry.name = 'package/${name.substring(root.length)}';
              encoder.add(entry);
            },
          );
          encoder.finish();
        } finally {
          source.closeSync();
          output.closeSync();
        }
      }
      if (!canonical || root != 'package/' || !gzipCanonical) {
        final sourceTar = InputFileStream(
          normalized.existsSync() ? normalized.path : tar.path,
        );
        final gzip = OutputFileStream(packed.path);
        try {
          const GZipEncoder().encodeStream(sourceTar, gzip);
        } finally {
          sourceTar.closeSync();
          gzip.closeSync();
        }
        if (packed.lengthSync() > _archiveLimit) {
          throw LocalPluginArchiveProblem.tooLarge;
        }
        packed.renameSync(path);
      }
      return (name: name, version: version);
    } on ArchiveLimitException {
      throw LocalPluginArchiveProblem.tooLarge;
    } on ArchiveException {
      throw formatProblem;
    } on FormatException {
      throw formatProblem;
    } finally {
      if (tar.existsSync()) tar.deleteSync();
      if (normalized.existsSync()) normalized.deleteSync();
      if (packed.existsSync()) packed.deleteSync();
    }
  }

  Future<void> discard() => _discard(_dir);

  static Future<void> _discard(Directory dir) async {
    try {
      await dir.delete(recursive: true);
    } on PathNotFoundException {
      // The engine's data may have been reset while the picker was open.
    }
  }
}
