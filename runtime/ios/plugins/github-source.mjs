import { gunzipSync, gzipSync } from 'node:zlib';
import { ARCHIVE_LIMITS } from '../../ohos/plugins/archive.mjs';
import { registryError } from '../../ohos/plugins/registry.mjs';
import { packTar, unpackTar } from '../../ohos/process/node_modules/modern-tar/dist/web/index.js';

// The catalog supplies an immutable commit, so GitHub's source archive is enough:
// no external git process, credentials helper, checkout hooks or build scripts.
export function githubSource(spec) {
  if (typeof spec !== 'string') return;
  const match = /^(?:git\+)?https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?#([a-fA-F0-9]{40})(?:&path:\/(.+))?$/.exec(spec);
  if (!match || ['.', '..'].includes(match[1]) || ['.', '..'].includes(match[2])) return;
  const path = match[4] ?? '';
  if (path && (/[\\\0]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..'))) return;
  return { url: `https://codeload.github.com/${match[1]}/${match[2]}/tar.gz/${match[3]}`, path };
}

export async function githubPackage(source, { fetchImpl, signal, timeoutMs = 30000 }) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  requestSignal.throwIfAborted();
  const response = await fetchImpl(source.url, { signal: requestSignal, redirect: 'error' });
  if (!response.ok) {
    await response.body?.cancel();
    throw registryError(`GitHub source download failed (HTTP ${response.status})`, 'ERR_PNPM_META_FETCH_FAIL');
  }
  const reader = response.body?.getReader();
  if (!reader) throw registryError('GitHub source archive is empty');
  let size = 0;
  const chunks = [];
  try {
    for (;;) {
      requestSignal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > ARCHIVE_LIMITS.compressedBytes) throw registryError('GitHub archive exceeds compressed byte limit');
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  requestSignal.throwIfAborted();
  const expanded = gunzipSync(Buffer.concat(chunks), { maxOutputLength: ARCHIVE_LIMITS.expandedBytes });
  let root, count = 0;
  const entries = await unpackTar(expanded, { strict: true, map(header) {
    requestSignal.throwIfAborted();
    if (++count > ARCHIVE_LIMITS.entries) throw registryError('GitHub archive exceeds entry limit');
    const name = header.name.replace(/\/$/, '');
    const parts = name.split('/');
    if (/[\\\0]/.test(name) || parts.some(part => !part || part === '.' || part === '..'))
      throw registryError('Unsafe GitHub archive path');
    root ??= parts[0];
    if (root !== parts[0]) throw registryError('GitHub archive contains multiple roots');
    const prefix = root + '/' + (source.path ? source.path + '/' : '');
    if (!name.startsWith(prefix)) return null;
    const relative = name.slice(prefix.length);
    if (!relative) return null;
    if (!['file', 'directory'].includes(header.type) || header.size > ARCHIVE_LIMITS.fileBytes ||
        Object.keys(header.pax ?? {}).some(key => key.startsWith('GNU.sparse.')))
      throw registryError('Unsupported GitHub archive entry');
    return { name: 'package/' + relative, type: header.type, size: header.size };
  } });
  const manifests = entries.filter(entry => entry.header.name === 'package/package.json');
  if (manifests.length !== 1 || manifests[0].header.type !== 'file' ||
      manifests[0].header.size > ARCHIVE_LIMITS.manifestBytes)
    throw registryError('GitHub source has no unique package.json at the selected path');
  const manifest = JSON.parse(Buffer.from(manifests[0].data).toString('utf8').replace(/^\uFEFF/, ''));
  if (typeof manifest.name !== 'string' || typeof manifest.version !== 'string' ||
      !manifest.dsh?.bundle || typeof manifest.dsh.bundle !== 'object')
    throw registryError('GitHub source is not a DSH plugin bundle');
  requestSignal.throwIfAborted();
  return { bytes: gzipSync(await packTar(entries)), manifest };
}
