import { isMainThread } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

if (isMainThread) {
  const { createIosPluginBackend } = await import('./backend.mjs');
  globalThis[Symbol.for('dsh.go.ohos.plugins')] = createIosPluginBackend();
  const entry = fileURLToPath(new URL('../../../node_modules/@deepseek-ai/dsh/lib/bin.js', import.meta.url));
  if (process.argv[1] === entry && process.argv[2] === 'web') {
    const { prepareBuiltinPlugins } = await import('./builtin.mjs');
    await prepareBuiltinPlugins();
  }
}
