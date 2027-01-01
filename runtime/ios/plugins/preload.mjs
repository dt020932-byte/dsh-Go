import { isMainThread } from 'node:worker_threads';

if (isMainThread) {
  const { createIosPluginBackend } = await import('./backend.mjs');
  globalThis[Symbol.for('dsh.go.ohos.plugins')] = createIosPluginBackend();
}
