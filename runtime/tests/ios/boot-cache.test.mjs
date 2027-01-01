import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('flushes compiled modules after readiness while embedded Node remains alive', async t => {
  const home = await mkdtemp(join(tmpdir(), 'ios-compile-cache-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  await writeFile(join(home, 'fixture.mjs'), 'export const value = ' + JSON.stringify('synthetic'.repeat(2000)) + ';');
  const preload = new URL('../../ios/boot/preload.mjs', import.meta.url).href;
  const script = [
    'import { readdirSync, statSync } from "node:fs";',
    'import { join } from "node:path";',
    'process.argv[2] = "web";',
    'const original = process.stdout.write;',
    'await import(' + JSON.stringify(preload) + ');',
    'await import(process.env.DSH_HOME + "/fixture.mjs");',
    'process.stdout.write("ready ?tok"); process.stdout.write("en=synthetic");',
    'await new Promise(resolve => setImmediate(resolve));',
    'if (process.stdout.write !== original) throw new Error("stdout was not restored");',
    'const files = p => readdirSync(p).flatMap(n => { const f=join(p,n); return statSync(f).isDirectory() ? files(f) : [f]; });',
    'if (!files(process.env.DSH_HOME + "/cache/node-compile").length) throw new Error("compile cache was not flushed before exit");',
  ].join('\n');
  const run = spawnSync(process.execPath, ['--jitless', '--input-type=module', '-e', script], {
    env: { ...process.env, DSH_HOME: home, NODE_DISABLE_COMPILE_CACHE: undefined }, encoding: 'utf8', timeout: 10000,
  });
  assert.equal(run.status, 0, run.stderr + run.stdout);
});
