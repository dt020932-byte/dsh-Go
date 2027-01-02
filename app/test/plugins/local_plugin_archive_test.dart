import 'dart:convert';
import 'dart:io';

import 'package:archive/archive.dart';
import 'package:dsh_app/share_code/guest_fs.dart';
import 'package:dsh_app/state/plugins/local_plugin_archive.dart';
import 'package:dsh_app/state/plugins/local_plugin_gzip.dart';
import 'package:flutter_test/flutter_test.dart';

const _imports = '/root/.dsh/profiles/web/.dsh-go-imports';
const _name = '@dsh-test/fixture-plugin';
const _version = '1.2.3';

ArchiveFile _manifest({
  String name = _name,
  bool withBundle = true,
  String path = 'package/package.json',
  String prefix = '',
}) => ArchiveFile.string(
  path,
  prefix +
      jsonEncode({
        'name': name,
        'version': _version,
        'dsh': {
          if (withBundle) 'bundle': {'patch': './cordis.patch.yml'},
        },
      }),
);

List<int> _pack(List<ArchiveFile> manifests, {String patch = '{}\n'}) {
  final output = OutputMemoryStream();
  final tar = TarEncoder()..start(output);
  // Write entries directly: Archive.add would replace a duplicate manifest.
  for (final manifest in manifests) {
    tar.add(manifest);
  }
  tar
    ..add(ArchiveFile.string('package/cordis.patch.yml', patch))
    ..finish();
  return gzip.encode(output.getBytes());
}

List<int> _withGzipHeader(List<int> bytes) {
  final header = [
    ...bytes.sublist(0, 3),
    0x1e,
    ...bytes.sublist(4, 10),
    3,
    0,
    1,
    2,
    3,
    ...utf8.encode('fixture.tar'),
    0,
    ...utf8.encode('fixture comment'),
    0,
  ];
  final checksum = getCrc32(header);
  return [
    ...header,
    checksum & 0xff,
    (checksum >> 8) & 0xff,
    ...bytes.sublist(10),
  ];
}

void main() {
  late Directory scratch;
  late GuestFs guest;

  setUp(() async {
    scratch = await Directory.systemTemp.createTemp('local-plugin-archive-');
    addTearDown(() async {
      await scratch.delete(recursive: true);
    });
    guest = GuestFs(await Directory('${scratch.path}/guest').create());
  });

  Future<File> writeSource(List<int> bytes) =>
      File('${scratch.path}/unrelated-9.9.9.tgz').writeAsBytes(bytes);

  test('stages original bytes and reads identity from the manifest', () async {
    final bytes = _pack([_manifest()]);
    final source = await writeSource(bytes);

    final staged = await LocalPluginArchive.stage(source, guest);

    expect(staged.name, _name);
    expect(staged.version, _version);
    expect(
      staged.spec,
      matches(
        '^$_imports'
        r'/import-[^/]+/package\.tgz$',
      ),
    );
    expect(staged.specFor(direct: false), staged.spec);
    expect(staged.specFor(direct: true), guest.file(staged.spec).path);
    expect(await guest.file(staged.spec).readAsBytes(), bytes);
    expect(await source.readAsBytes(), bytes);
  });

  test(
    'copies of the same plugin are staged and discarded independently',
    () async {
      final firstBytes = _pack([_manifest()]);
      final secondBytes = _pack([_manifest()], patch: '# changed\n{}\n');
      final source = await writeSource(firstBytes);
      final first = await LocalPluginArchive.stage(source, guest);

      await source.writeAsBytes(secondBytes);
      final second = await LocalPluginArchive.stage(source, guest);

      final firstFile = guest.file(first.spec);
      final secondFile = guest.file(second.spec);
      expect(second.spec, isNot(first.spec));
      expect(await firstFile.readAsBytes(), firstBytes);
      expect(await secondFile.readAsBytes(), secondBytes);

      await first.discard();
      expect(await firstFile.parent.exists(), isFalse);
      expect(await secondFile.readAsBytes(), secondBytes);

      await second.discard();
      expect(await secondFile.parent.exists(), isFalse);
      expect(await source.readAsBytes(), secondBytes);
    },
  );

  for (final root in ['', './', 'plugin-1.2.3/', './package/']) {
    test(
      'accepts tarball layout $root and normalizes it for the engine',
      () async {
        final output = OutputMemoryStream();
        final tar = TarEncoder()..start(output);
        tar.add(_manifest(path: '${root}package.json', prefix: '\uFEFF'));
        tar.add(ArchiveFile.string('${root}cordis.patch.yml', '[]\n'));
        tar.finish();
        final source = await writeSource(gzip.encode(output.getBytes()));
        final staged = await LocalPluginArchive.stage(source, guest);
        expect(staged.name, _name);
        final normalized = TarDecoder().decodeBytes(
          gzip.decode(await guest.file(staged.spec).readAsBytes()),
          verify: true,
        );
        expect(
          normalized.files.map((entry) => entry.name),
          containsAll(['package/package.json', 'package/cordis.patch.yml']),
        );
      },
    );
  }

  test(
    'accepts npm names that start with underscore or contain tilde',
    () async {
      final source = await writeSource(
        _pack([_manifest(name: '@scope/_fixture~plugin')]),
      );
      expect(
        (await LocalPluginArchive.stage(source, guest)).name,
        '@scope/_fixture~plugin',
      );
    },
  );

  test('normalizes repeated path separators accepted by Android', () async {
    final bytes = _pack([
      ArchiveFile.directory('package///'),
      _manifest(path: 'package//package.json'),
      ArchiveFile.string('package//lib///index.js', 'export default 42;'),
    ]);
    final source = await writeSource(bytes);
    final staged = await LocalPluginArchive.stage(source, guest);
    final normalized = TarDecoder().decodeBytes(
      gzip.decode(await guest.file(staged.spec).readAsBytes()),
      verify: true,
    );
    expect(staged.name, _name);
    expect(
      normalized.files.map((entry) => entry.name),
      containsAll(['package/package.json', 'package/lib/index.js']),
    );
    expect(await source.readAsBytes(), bytes);
  });

  for (final padding in [1, 8, 512]) {
    test('accepts $padding trailing gzip padding bytes', () async {
      // Repacking would give the TAR entries new modification times.
      final original = _pack([_manifest()]);
      final bytes = [...original, ...List.filled(padding, 0)];
      final source = await writeSource(bytes);
      final staged = await LocalPluginArchive.stage(source, guest);

      expect(staged.name, _name);
      final normalized = await guest.file(staged.spec).readAsBytes();
      expect(normalized, isNot(bytes));
      expect(gzip.decode(normalized), gzip.decode(original));
      expect(await source.readAsBytes(), bytes);
    });
  }

  test('accepts concatenated gzip members followed by padding', () async {
    final tar = gzip.decode(_pack([_manifest()]));
    final middle = tar.length ~/ 2;
    final bytes = [
      ...gzip.encode([]),
      ...gzip.encode(tar.sublist(0, middle)),
      ...gzip.encode(tar.sublist(middle)),
      ...gzip.encode([]),
      ...List.filled(512, 0),
    ];
    final source = await writeSource(bytes);
    final staged = await LocalPluginArchive.stage(source, guest);

    expect(staged.name, _name);
    expect(gzip.decode(await guest.file(staged.spec).readAsBytes()), tar);
    expect(await source.readAsBytes(), bytes);
  });

  test(
    'accepts optional gzip header fields and checksum with padding',
    () async {
      final original = _pack([_manifest()]);
      final bytes = [..._withGzipHeader(original), ...List.filled(512, 0)];
      final source = await writeSource(bytes);
      final staged = await LocalPluginArchive.stage(source, guest);

      expect(staged.name, _name);
      final normalized = await guest.file(staged.spec).readAsBytes();
      expect(gzip.decode(normalized), gzip.decode(original));
      expect(await source.readAsBytes(), bytes);
    },
  );

  test('enforces the decoded size limit across gzip members', () {
    final member = gzip.encode(List.filled(65536, 42));
    final output = OutputMemoryStream();

    expect(
      () => decodeLocalPluginGzip(
        InputMemoryStream([...member, ...member]),
        output,
        maxOutputSize: 65536,
      ),
      throwsA(isA<ArchiveLimitException>()),
    );
    expect(output.length, 65536);
  });

  test('accepts multiple output chunks up to the decoded size limit', () {
    final payload = List.generate(3 * 1024 * 1024, (index) => index % 251);
    final output = OutputMemoryStream();

    decodeLocalPluginGzip(
      InputMemoryStream(gzip.encode(payload)),
      output,
      maxOutputSize: payload.length,
    );

    expect(output.getBytes(), payload);
  });

  final invalidFixtures = <String, (List<int> Function(), String)>{
    'damaged gzip': (() => [0x1f, 0x8b, 0x08], 'invalid'),
    'empty gzip': (() => [], 'invalid'),
    'gzip header checksum mismatch': (
      () {
        final bytes = _withGzipHeader(_pack([_manifest()]));
        bytes[12] ^= 1;
        return [...bytes, ...List.filled(512, 0)];
      },
      'invalid',
    ),
    'truncated gzip extra field': (
      () => [0x1f, 0x8b, 8, 4, ...List.filled(6, 0), 0xff, 0xff],
      'invalid',
    ),
    'unterminated gzip filename': (
      () => [0x1f, 0x8b, 8, 8, ...List.filled(6, 0), 42],
      'invalid',
    ),
    'reserved gzip flags': (
      () {
        final bytes = _pack([_manifest()]);
        bytes[3] |= 0x20;
        return bytes;
      },
      'invalid',
    ),
    'gzip CRC mismatch with padding': (
      () {
        final bytes = _pack([_manifest()]);
        bytes[bytes.length - 8] ^= 1;
        return [...bytes, ...List.filled(512, 0)];
      },
      'invalid',
    ),
    'gzip length mismatch with padding': (
      () {
        final bytes = _pack([_manifest()]);
        bytes[bytes.length - 4] ^= 1;
        return [...bytes, ...List.filled(512, 0)];
      },
      'invalid',
    ),
    'truncated gzip trailer': (
      () {
        final bytes = _pack([_manifest()]);
        return bytes.sublist(0, bytes.length - 1);
      },
      'invalid',
    ),
    'nonzero data after gzip': (
      () => [
        ..._pack([_manifest()]),
        ...List.filled(512, 0),
        1,
      ],
      'invalid',
    ),
    'damaged second gzip member': (
      () {
        final bytes = gzip.encode([]);
        bytes[bytes.length - 8] ^= 1;
        return [
          ..._pack([_manifest()]),
          ...bytes,
          ...List.filled(8, 0),
        ];
      },
      'invalid',
    ),
    'invalid tar in valid gzip': (
      () => gzip.encode(utf8.encode('not a tar archive')),
      'invalidTar',
    ),
    'traversal': (
      () => _pack([_manifest(), ArchiveFile.string('package/../escape', 'x')]),
      'unsafePath',
    ),
    'absolute path': (
      () => _pack([_manifest(), ArchiveFile.string('/escape', 'x')]),
      'unsafePath',
    ),
    'symbolic link': (
      () => _pack([
        _manifest(),
        ArchiveFile.symlink('package/link', '../../escape'),
      ]),
      'unsafePath',
    ),
    'missing dsh.bundle': (
      () => _pack([_manifest(withBundle: false)]),
      'missingBundle',
    ),
    'duplicate package/package.json': (
      () => _pack([_manifest(), _manifest(name: '@dsh-test/other-plugin')]),
      'manifest',
    ),
  };

  for (final fixture in invalidFixtures.entries) {
    test('rejects ${fixture.key} without leaving a staged copy', () async {
      final bytes = fixture.value.$1();
      final source = await writeSource(bytes);

      await expectLater(
        LocalPluginArchive.stage(source, guest),
        throwsA(
          isA<LocalPluginArchiveProblem>().having(
            (problem) => problem.name,
            'problem',
            fixture.value.$2,
          ),
        ),
      );

      final imports = guest.dir(_imports);
      if (await imports.exists()) {
        expect(await imports.list(followLinks: false).toList(), isEmpty);
      }
      expect(await source.readAsBytes(), bytes);
    });
  }
}
