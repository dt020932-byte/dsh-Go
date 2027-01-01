import 'package:archive/archive.dart';

bool decodeLocalPluginGzip(
  InputStream input,
  OutputStream output, {
  required int maxOutputSize,
}) {
  var members = 0;
  while (!input.isEOS) {
    if (members > 0 && input.peekBytes(1).readByte() == 0) {
      while (!input.isEOS) {
        if (input.readByte() != 0) {
          throw ArchiveException('Invalid gzip padding');
        }
      }
      return false;
    }
    final headerStart = input.position;
    if (input.length < 10 ||
        input.readUint16() != 0x8b1f ||
        input.readByte() != 8) {
      throw ArchiveException('Invalid gzip header');
    }
    final flags = input.readByte();
    if (flags & 0xe0 != 0) {
      throw ArchiveException('Invalid gzip flags');
    }
    input.skip(6);
    if (flags & 4 != 0) {
      if (input.length < 2) {
        throw ArchiveException('Truncated gzip extra field');
      }
      final length = input.readUint16();
      if (input.length < length) {
        throw ArchiveException('Truncated gzip extra field');
      }
      input.skip(length);
    }
    for (final flag in [8, 16]) {
      if (flags & flag != 0) {
        while (true) {
          if (input.isEOS) {
            throw ArchiveException('Truncated gzip header');
          }
          if (input.readByte() == 0) {
            break;
          }
        }
      }
    }
    if (flags & 2 != 0) {
      if (input.length < 2) {
        throw ArchiveException('Truncated gzip header checksum');
      }
      final header = input.subset(
        position: headerStart,
        length: input.position - headerStart,
      );
      var checksum = 0;
      while (!header.isEOS) {
        final count = header.length < 8192 ? header.length : 8192;
        checksum = getCrc32(header.readBytes(count).toUint8List(), checksum);
      }
      if (input.readUint16() != (checksum & 0xffff)) {
        throw ArchiveChecksumException('Invalid gzip header checksum');
      }
    }
    var size = 0;
    var checksum = 0;
    final memberStart = output.length;
    final checked = SinkOutputStream(_OutputSink(output))
      ..watch = (bytes) {
        size += bytes.length;
        if (memberStart + size > maxOutputSize) {
          throw ArchiveLimitException(
            'Plugin archive exceeds decoded size limit',
          );
        }
        checksum = getCrc32(bytes, checksum);
      };
    final inflate = Inflate.stream(input, output: checked, throwOnError: true);
    checked.flush();
    if (!inflate.isFinished || input.length < 8) {
      throw ArchiveException('Truncated gzip member');
    }
    if (input.readUint32() != checksum) {
      throw ArchiveChecksumException('Invalid gzip checksum');
    }
    if (input.readUint32() != (output.length - memberStart) % 0x100000000) {
      throw ArchiveException('Invalid gzip member size');
    }
    members++;
  }
  if (members == 0) {
    throw ArchiveException('Empty gzip archive');
  }
  return members == 1;
}

class _OutputSink implements Sink<List<int>> {
  _OutputSink(this.output);

  final OutputStream output;

  @override
  void add(List<int> bytes) => output.writeBytes(bytes);

  @override
  void close() => output.flush();
}
