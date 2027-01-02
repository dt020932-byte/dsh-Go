#!/usr/bin/env python3
"""Put an opaque TGZ in a separate unsigned IPA. Only the device installs it."""

import argparse
import importlib.util
import json
from pathlib import Path
import shutil
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[2]
PLUGINS = 'runtime/ios/plugins'
RUNTIME = 'Payload/Runner.app/dsh-runtime/runtime.zip'
spec = importlib.util.spec_from_file_location('composer', ROOT / 'runtime/ohos/package/compose-runtime.py')
composer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(composer)
specialization_spec = importlib.util.spec_from_file_location('ios_specialization', ROOT / 'tooling/ios/specialize-runtime.py')
specialization = importlib.util.module_from_spec(specialization_spec)
specialization_spec.loader.exec_module(specialization)


def private_preload(source, digest):
    hook = '    await prepareBuiltinPlugins();\n'
    if source.count(hook) != 1 or 'bundled-archive.mjs' in source:
        raise ValueError('Unexpected iOS plugin preload')
    return source.replace(hook, hook + """    try {
      const { installBundledArchive } = await import('./bundled-archive.mjs');
      await installBundledArchive('%s');
    } catch {
      console.warn('[dsh-go] 内置插件未能安装，已保留原配置。请检查网络和插件兼容性。');
    }
""" % digest)


def add_plugin(tree, archive):
    if not 0 < archive.stat().st_size <= 64 * 1024 * 1024:
        raise ValueError('Plugin file size outside iOS import limits')
    manifest_path = tree / 'manifest.json'
    manifest = json.loads(manifest_path.read_bytes())
    files = tree / 'files'
    rows = {item['path']: item for item in manifest['files']}
    directory = files / PLUGINS
    payload = directory / 'bundled.tgz'
    loader = directory / 'bundled-archive.mjs'
    preload = directory / 'preload.mjs'
    if payload.exists() or loader.exists() or preload.read_bytes() != (ROOT / PLUGINS / preload.name).read_bytes():
        raise ValueError('Requires an unmodified iOS plugin preload')
    shutil.copyfile(archive, payload)
    digest = composer.file_digest(archive)
    if digest != composer.file_digest(payload):
        raise ValueError('Plugin changed while copying')
    shutil.copyfile(ROOT / PLUGINS / loader.name, loader)
    preload.write_text(private_preload(preload.read_text(), digest))
    # Bring older unsigned builds up to the current builtin bootstrap contract.
    builtin = directory / 'builtin.mjs'
    shutil.copyfile(ROOT / PLUGINS / builtin.name, builtin)
    backend_files = []
    for name in ('backend.mjs', 'github-source.mjs'):
        path = directory / name
        shutil.copyfile(ROOT / PLUGINS / name, path)
        backend_files.append(path)
    manager = files / specialization.PLUGIN_MANAGER
    manager.write_bytes(specialization.github_backend_for_ios(manager.read_bytes()))
    installation = files / specialization.INSTALL_MANIFEST
    installation.write_bytes(specialization.builtin_installation_manifest(installation.read_bytes()))
    desktop = []
    for name in specialization.DESKTOP_PATCHES:
        path = files / name
        data = path.read_bytes()
        if any(('- id: ' + entry[0] + '\n').encode() in data for entry in specialization.DESKTOP_PATCHES[name]):
            path.write_bytes(specialization.desktop_rows_for_ios(name, data))
        desktop.append(path)
    for path in (payload, loader, preload, builtin, installation, manager, *backend_files, *desktop):
        name = path.relative_to(files).as_posix()
        rows[name] = {'path': name, 'size': path.stat().st_size, 'sha256': composer.file_digest(path)}
    manifest['files'] = [rows[name] for name in sorted(rows)]
    identity = composer.digest(composer.json_bytes({
        'target': 'ios', 'dsh': manifest['dshVersion'], 'node': manifest['nodeVersion'], 'files': manifest['files'],
    }))
    manifest['runtimeVersion'] = 'ios-' + identity[:24]
    manifest_path.write_bytes(composer.json_bytes(manifest))


def bundle(ipa, archive, output):
    with zipfile.ZipFile(ipa) as source, tempfile.TemporaryDirectory(dir=output.parent) as work:
        if 'Payload/Runner.app/_CodeSignature/CodeResources' in source.namelist():
            raise ValueError('Use the unsigned iOS build')
        work = Path(work)
        tree = work / 'tree'
        original = work / 'original.zip'
        with source.open(RUNTIME) as reader, original.open('xb') as target:
            shutil.copyfileobj(reader, target)
        with zipfile.ZipFile(original) as runtime:
            runtime.extractall(tree)
        original.unlink()
        add_plugin(tree, archive)
        runtime_path = work / 'runtime.zip'
        composer.write_runtime_archive(tree, runtime_path)
        shutil.rmtree(tree)
        result = work / 'private.ipa'
        with zipfile.ZipFile(result, 'x', allowZip64=False) as dest:
            for member in source.infolist():
                data = runtime_path.open('rb') if member.filename == RUNTIME else source.open(member)
                with data, dest.open(member, 'w') as writer:
                    shutil.copyfileobj(data, writer, 1024 * 1024)
        with zipfile.ZipFile(result) as check:
            if check.testzip() is not None:
                raise ValueError('IPA verification failed')
        result.chmod(0o600)
        output.hardlink_to(result)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('ipa', type=Path)
    parser.add_argument('archive', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    bundle(args.ipa, args.archive, args.output)
