import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { loadProfile, readProfileManifest, resolveProfileDir } from '@deepseek-ai/dsh-app-boot';
import { withFileLock } from '@deepseek-ai/dsh-atomic-write';
import { ARCHIVE_LIMITS } from '../../ohos/plugins/archive.mjs';
import { packTar, unpackTar } from '../../ohos/process/node_modules/modern-tar/dist/web/index.js';

// Only the phone opens the bundled TGZ. Normalize a disposable copy just as
// the file picker does, leaving all installation checks to the same backend.
async function normalize(bytes) {
  const { buffer, engine } = gunzipSync(bytes, { info: true, maxOutputLength: ARCHIVE_LIMITS.expandedBytes });
  if (bytes.subarray(engine.bytesWritten).some(byte => byte !== 0)) throw new Error('Invalid gzip trailer');
  let count = 0;
  const entries = await unpackTar(buffer, { strict: true, map(header) {
    if (++count > ARCHIVE_LIMITS.entries || !['file', 'directory'].includes(header.type) ||
        header.size > ARCHIVE_LIMITS.fileBytes || header.name.startsWith('/') ||
        /[\\\0]/.test(header.name) || Object.keys(header.pax ?? {}).some(k => k.startsWith('GNU.sparse.'))) {
      throw new Error('Unsupported archive entry');
    }
    const parts = header.name.replace(/^(?:\.\/)+/, '').split('/').filter(Boolean);
    if (header.type === 'directory' && (!parts.length || parts.join('/') === '.')) return null;
    if (!parts.length || parts.some(part => part === '..' || part === '.')) throw new Error('Unsafe path');
    return { name: parts.join('/'), type: header.type, size: header.size };
  } });
  const root = entries.some(e => e.header.name === 'package.json') ? '' :
    entries.find(e => /^[^/]+\/package\.json$/.test(e.header.name))?.header.name.split('/')[0];
  if (root === undefined) throw new Error('Missing manifest');
  const files = [];
  for (const entry of entries) {
    const name = entry.header.name;
    if (root && name === root && entry.header.type === 'directory') continue;
    if (root && !name.startsWith(root + '/')) throw new Error('Multiple archive roots');
    entry.header.name = 'package/' + (root ? name.slice(root.length + 1) : name);
    files.push(entry);
  }
  return gzipSync(await packTar(files));
}

export async function installBundledArchive(digest) {
  const backend = globalThis[Symbol.for('dsh.go.ohos.plugins')];
  const dir = resolveProfileDir('web');
  const installAnchor = fileURLToPath(new URL('../../../node_modules/@deepseek-ai/dsh/package.json', import.meta.url));
  await withFileLock(join(dir, 'package.json'), async () => {
    backend.recoverProfile(dir);
    const profile = readProfileManifest('dsh-go-ios', dir);
    // Commit this receipt with the enabled bundle. A subsequent user disable
    // or uninstall must survive a restart, including iOS plugin recovery.
    if (profile.dshGoBundledArchive === digest) return;
    const bytes = await readFile(new URL('./bundled.tgz', import.meta.url));
    if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error('Archive mismatch');
    const imports = join(dir, '.dsh-go-imports');
    await mkdir(imports, { recursive: true, mode: 0o700 });
    if (await realpath(imports) !== join(await realpath(dir), '.dsh-go-imports')) throw new Error('Invalid staging path');
    const stage = await mkdtemp(join(imports, 'import-builtin-'));
    try {
      const spec = join(stage, 'package.tgz');
      await writeFile(spec, await normalize(bytes), { flag: 'wx', mode: 0o600 });
      const view = await backend.view(dir, spec, { fields: ['name', 'version'] });
      if (view.exitCode !== 0) throw new Error('Invalid plugin');
      const expected = JSON.parse(view.stdout);
      const { name } = expected;
      if (Object.hasOwn(profile.dependencies ?? {}, name) || profile.dsh.profile.bundles.includes(name)) return;
      const home = process.env.DSH_HOME;
      const tx = backend.begin({ dir });
      let success = false;
      try {
        const result = await backend.run({ dir, home, installAnchor }, ['add', spec],
          { expected, signal: AbortSignal.timeout(15000) });
        if (result.exitCode !== 0) throw new Error('Installation rejected');
        const updated = readProfileManifest('dsh-go-ios', dir);
        updated.dsh.profile.bundles.push(name);
        updated.dshGoBundledArchive = digest;
        tx.writeManifest(updated);
        const loaded = loadProfile('dsh-go-ios', 'web', installAnchor, home, { readOnly: true, userLayer: false });
        if (!loaded.layers.some(layer => layer.packageName === name)) throw new Error('Incompatible bundle');
        success = true;
      } finally { tx.finish(success); }
    } finally { await rm(stage, { recursive: true, force: true }); }
  });
}
