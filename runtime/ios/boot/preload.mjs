import { isMainThread } from 'node:worker_threads';
import { enableCompileCache, flushCompileCache } from 'node:module';
import { join } from 'node:path';

// Embedded Node stays alive after readiness, so its usual exit-time cache flush
// arrives too late to help if iOS terminates the app while it is suspended.
if (isMainThread && process.argv[2] === 'web' && process.env.DSH_HOME) {
  const result = enableCompileCache(join(process.env.DSH_HOME, 'cache', 'node-compile'));
  if (result.directory) {
    const write = process.stdout.write;
    let tail = '';
    const restore = () => {
      clearTimeout(timer);
      if (process.stdout.write === watch) process.stdout.write = write;
    };
    function watch(chunk, ...args) {
      const result = Reflect.apply(write, this, [chunk, ...args]);
      const text = tail + (typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString());
      if (text.includes('?token=')) {
        restore();
        setImmediate(flushCompileCache);
      } else tail = text.slice(-6);
      return result;
    }
    const timer = setTimeout(restore, 120000);
    timer.unref();
    process.stdout.write = watch;
  }
}
