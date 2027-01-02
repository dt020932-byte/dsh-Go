import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { createHash } from 'node:crypto';
import { createPluginBackend } from '../../ohos/plugins/backend.mjs';
import { parseRegistrySpec, registryError } from '../../ohos/plugins/registry.mjs';
import { createTarDecoder } from '../../ohos/process/node_modules/modern-tar/dist/web/index.js';
import { githubSource, githubPackage } from './github-source.mjs';

const localSpec = spec => typeof spec === 'string' && isAbsolute(spec) &&
  basename(spec) === 'package.tgz' && basename(dirname(spec)).startsWith('import-') &&
  basename(dirname(dirname(spec))) === '.dsh-go-imports';

async function snapshot(dir, spec, signal) {
  const path = await realpath(spec);
  const imports = await realpath(join(dir, '.dsh-go-imports'));
  if (dirname(dirname(path)) !== imports) throw registryError('本地插件包不在当前配置的导入目录中。');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  let bytes;
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 64 * 1024 * 1024) throw registryError('本地插件包必须是 64 MiB 以内的文件。');
    bytes = await file.readFile({ signal });
  } finally { await file.close(); }
  if (bytes.length > 64 * 1024 * 1024) throw registryError('本地插件包超过大小限制。');
  const controller = new AbortController();
  const operationSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const decoder = createTarDecoder({ strict: true });
  let expanded = 0, count = 0, manifest, pipeError;
  const bounded = new TransformStream({ transform(chunk, stream) {
    expanded += chunk.byteLength;
    if (expanded > 128 * 1024 * 1024) throw registryError('本地插件包解压后超过大小限制。');
    stream.enqueue(chunk);
  } });
  const pipe = new Response(bytes).body.pipeThrough(new DecompressionStream('gzip'))
    .pipeThrough(bounded).pipeTo(decoder.writable, { signal: operationSignal })
    .catch(error => { pipeError = error; });
  try {
    for await (const { header, body } of decoder.readable) {
      operationSignal.throwIfAborted();
      if (++count > 10000) throw registryError('本地插件包文件数量超过限制。');
      const isManifest = header.name === 'package/package.json';
      if (isManifest && (manifest !== undefined || header.type !== 'file' || header.size > 1024 * 1024))
        throw registryError('本地插件包的 package.json 无效。');
      const chunks = [];
      let size = 0;
      for await (const chunk of body) {
        if (!isManifest) continue;
        size += chunk.byteLength;
        if (size > 1024 * 1024) throw registryError('本地插件包的 package.json 过大。');
        chunks.push(Buffer.from(chunk));
      }
      if (isManifest) manifest = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, ''));
    }
    await pipe;
    if (pipeError) throw pipeError;
  } finally { controller.abort(); await pipe; }
  if (!manifest || typeof manifest.name !== 'string' || typeof manifest.version !== 'string' ||
      !manifest.dsh?.bundle || typeof manifest.dsh.bundle !== 'object')
    throw registryError('本地插件包缺少名称、版本或 dsh.bundle 声明。');
  parseRegistrySpec(manifest.name);
  return { bytes, manifest };
}

export function createIosPluginBackend({ fetchImpl = globalThis.fetch } = {}) {
  const backend = createPluginBackend({ fetchImpl });
  async function source(dir, spec, options) {
    const github = githubSource(spec);
    const { bytes, manifest } = github
      ? await githubPackage(github, { fetchImpl, ...options })
      : await snapshot(dir, spec, options.signal);
    parseRegistrySpec(manifest.name);
    const digest = createHash('sha512').update(bytes).digest('base64');
    const origin = 'https://dsh-go-local.invalid';
    const archiveUrl = `${origin}/package.tgz`;
    const metadata = { ...manifest, dist: { integrity: `sha512-${digest}`, tarball: archiveUrl } };
    const packument = { 'dist-tags': { latest: manifest.version }, versions: { [manifest.version]: metadata } };
    const localFetch = async (url, options) => {
      options?.signal?.throwIfAborted();
      const requested = new URL(url);
      if (requested.href === archiveUrl) return new Response(bytes);
      if (decodeURIComponent(requested.pathname.slice(1)) === manifest.name) return Response.json(packument);
      if (requested.origin === origin) throw registryError('无效的本地插件数据请求。');
      return fetchImpl(url, options);
    };
    return { backend: createPluginBackend({ fetchImpl: localFetch }), spec: `${manifest.name}@${manifest.version}` };
  }
  return {
    ...backend,
    accepts(spec) { return localSpec(spec) || !!githubSource(spec) || backend.accepts(spec); },
    async view(dir, spec, options) {
      if (!localSpec(spec) && !githubSource(spec)) return backend.view(dir, spec, options);
      const local = await source(dir, spec, options);
      return local.backend.view(dir, local.spec, options);
    },
    async run(context, args, options) {
      if (args[0] !== 'add' || (!localSpec(args[1]) && !githubSource(args[1]))) return backend.run(context, args, options);
      const local = await source(context.dir, args[1], options);
      return local.backend.run(context, [args[0], local.spec, ...args.slice(2)], options);
    },
  };
}
