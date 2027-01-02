import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { githubSource, githubPackage } from '../../ios/plugins/github-source.mjs';
import { createIosPluginBackend } from '../../ios/plugins/backend.mjs';
import { beginTransaction } from '../../ohos/plugins/store.mjs';
import { packTar } from '../../ohos/process/node_modules/modern-tar/dist/web/index.js';
import { toolSource } from '../ohos/plugin-package-fixture.mjs';

const commit = 'a'.repeat(40);
const spec = `git+https://github.com/example/fixture.git#${commit}`;
const prefix = resolve(process.env.DSH_PREFIX);
const manifest = { name: 'ios-github-fixture', version: '1.0.0', type: 'module',
  exports: { '.': './index.mjs', './package.json': './package.json' },
  dsh: { bundle: { patch: 'cordis.patch.yml' } } };
async function archive(extra = {}, subdir = '') {
  return gzipSync(await packTar(Object.entries({
    'package.json': JSON.stringify(manifest), 'cordis.patch.yml': '[]\n',
    'index.mjs': toolSource('1.0.0'), ...extra,
  }).map(([name, data]) => {
    const bytes = Buffer.from(data);
    return { header: { name: `fixture-${commit}/${subdir}${name}`, type: 'file', size: bytes.length }, data: bytes };
  })));
}

test('accepts commit-pinned GitHub catalog targets and safe subdirectories', () => {
  assert.deepEqual(githubSource(spec), { url: `https://codeload.github.com/example/fixture/tar.gz/${commit}`, path: '' });
  assert.equal(githubSource(spec + '&path:/plugins/fixture').path, 'plugins/fixture');
  for (const invalid of [spec.replace(commit, 'main'), spec.replace('github.com', 'other.example'),
    spec.replace('https:', 'http:'), spec + '&path:/../escape', spec + '&path://absolute']) {
    assert.equal(githubSource(invalid), undefined, invalid);
  }
});

test('normalizes the selected source directory without running package code', async () => {
  const data = await archive({}, 'plugins/fixture/');
  const result = await githubPackage(githubSource(spec + '&path:/plugins/fixture'), {
    fetchImpl: async () => new Response(data),
  });
  assert.equal(result.manifest.name, manifest.name);
});

test('installs a GitHub bundle and recovers the installed generation offline', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ios-github-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'package.json'), JSON.stringify({ private: true, dependencies: {} }));
  const data = await archive();
  const requests = [];
  const backend = createIosPluginBackend({ fetchImpl: async (url, options) => {
    requests.push(String(url));
    assert.equal(options.redirect, 'error');
    assert.equal(String(url), githubSource(spec).url);
    return new Response(data);
  } });
  assert.equal(backend.accepts(spec), true);
  const inspection = await backend.view(dir, spec, { fields: ['name', 'version'] });
  assert.equal(inspection.exitCode, 0, inspection.stderr);
  assert.equal(JSON.parse(inspection.stdout).name, manifest.name);
  const tx = beginTransaction(dir);
  let success = false;
  try {
    const result = await backend.run({ dir, home: dir, installAnchor: join(prefix, 'node_modules/@deepseek-ai/dsh/package.json') },
      ['add', spec], {});
    assert.equal(result.exitCode, 0, result.output);
    success = true;
  } finally { tx.finish(success); }
  assert.equal(requests.length, 2);
  const active = await readFile(join(dir, '.plugin-manager/ohos/active.json'), 'utf8');
  createIosPluginBackend({ fetchImpl: () => { throw new Error('Offline'); } }).recoverProfile(dir);
  assert.equal(await readFile(join(dir, '.plugin-manager/ohos/active.json'), 'utf8'), active);
});

test('rejects missing manifests, traversal and HTTP errors before installation', async () => {
  await assert.rejects(githubPackage(githubSource(spec), { fetchImpl: async () => new Response('', { status: 404 }) }), /HTTP 404/);
  await assert.rejects(githubPackage(githubSource(spec + '&path:/absent'), { fetchImpl: async () => new Response(await archive()) }), /package.json/);
  await assert.rejects(githubPackage(githubSource(spec), { fetchImpl: async () => new Response(await archive({ '../escape': 'bad' })) }), /Unsafe/);
});

test('cancellation prevents the source request', async () => {
  await assert.rejects(githubPackage(githubSource(spec), { signal: AbortSignal.abort(),
    fetchImpl: () => { throw new Error('Request must not run'); } }), { name: 'AbortError' });
});

test('the real manager installs, activates and reloads a GitHub catalog bundle', async t => {
  const { fixture, name, runInstalledTool } = await import('../ohos/plugin-package-harness.mjs');
  const key = Symbol.for('dsh.go.ohos.plugins'), previous = globalThis[key], platform = process.platform;
  Object.defineProperty(process, 'platform', { value: 'openharmony' });
  try {
    const host = await fixture(t, {}, { requireOhos: false });
    const data = await archive({ 'package.json': JSON.stringify({ ...manifest, name }) });
    globalThis[key] = createIosPluginBackend({ fetchImpl: async url => {
      assert.equal(String(url), githubSource(spec).url);
      return new Response(data);
    } });
    assert.equal((await host.manager.inspect(spec)).status, 'accepted');
    const result = await host.manager.installBundle(spec, { enabled: true });
    assert.notEqual(result.application, 'failed', JSON.stringify(result));
    assert.equal(result.error, undefined, JSON.stringify(result));
    const bundle = (await host.manager.listBundles()).find(row => row.name === name);
    assert.equal(bundle.installed, true);
    assert.equal(bundle.enabled, true);
    await host.restartActive();
    await runInstalledTool(host.dir, '1.0.0');
  } finally {
    Object.defineProperty(process, 'platform', { value: platform });
    if (previous === undefined) delete globalThis[key]; else globalThis[key] = previous;
  }
});
