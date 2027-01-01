import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

let ready;
export function startBuiltinCompression() {
  if (process.env.BILLION_CONTEXT_PLUGIN === '0' || process.env.BILI_NATIVE_DSH === '0') return;
  return ready ??= start();
}

async function start() {
  // iOS cannot load native addons downloaded after signing. The upstream engine
  // uses built-in SQLite when available and otherwise keeps its JSON store.
  process.env.BILI_SQLITE_AUTO_DOWNLOAD = '0';
  // The published DSH adapter uses attach/spawn. Its shipped inline engine
  // exposes the same HTTP dispatcher, so own a loopback listener in this Node
  // process and attach the adapter to it without spawning an OS process.
  const require = createRequire(import.meta.url);
  const entry = new URL('./dist/inline-engine.js', pathToFileURL(require.resolve('billion-context/package.json')));
  let engine;
  const server = createServer(async (request, response) => {
    try {
      engine ??= import(entry.href).then(module => module.getInlineEngine());
      await (await engine).dispatchHttp(request, response);
    } catch {
      if (!response.headersSent) response.writeHead(503);
      response.end('Context compression is unavailable');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  server.unref();
  process.env.BILLION_CONTEXT_ATTACH = 'http://127.0.0.1:' + server.address().port;
}
