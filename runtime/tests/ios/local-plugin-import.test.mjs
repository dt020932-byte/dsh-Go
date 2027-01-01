import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createIosPluginBackend } from '../../ios/plugins/backend.mjs';
import { beginTransaction } from '../../ohos/plugins/store.mjs';
import { tarFile, toolSource } from '../ohos/plugin-package-fixture.mjs';

const name = 'ios-local-fixture';
const prefix = resolve(process.env.DSH_PREFIX);
const installAnchor = join(prefix, 'node_modules/@deepseek-ai/dsh/package.json');

async function fixture(context, overrides = {}, files = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'ios-local-plugin-'));
  context.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'profile', private: true, dependencies: {} }));
  const imports = join(dir, '.dsh-go-imports', 'import-fixture');
  await mkdir(imports, { recursive: true });
  const spec = join(imports, 'package.tgz');
  const manifest = { name, version: '1.2.3', dsh: { bundle: { patch: 'cordis.patch.yml' } }, ...overrides };
  await writeFile(spec, gzipSync(Buffer.concat([
    tarFile('package.json', JSON.stringify(manifest)), tarFile('cordis.patch.yml', '[]\n'),
    tarFile('index.cjs', 'module.exports = 42;'),
    ...Object.entries(files).map(([path, content]) => tarFile(path, content)), Buffer.alloc(1024),
  ])));
  const requests = [];
  const backend = createIosPluginBackend({ fetchImpl: async url => {
    requests.push(String(url));
    throw new Error('Unexpected network request');
  } });
  return { dir, spec, backend, requests, context: { dir, home: dir, installAnchor } };
}

test('reads local package identity without contacting a registry', async context => {
  const fixtureData = await fixture(context);
  const answer = await fixtureData.backend.view(fixtureData.dir, fixtureData.spec, { fields: ['name', 'version'] });
  assert.equal(answer.exitCode, 0, answer.stderr);
  assert.deepEqual(JSON.parse(answer.stdout), { name, version: '1.2.3' });
  assert.deepEqual(fixtureData.requests, []);
});

test('installs a local bundle transactionally, survives backend recreation, and removes it', async context => {
  const fixtureData = await fixture(context);
  let transaction = beginTransaction(fixtureData.dir);
  let committed = false;
  try {
    const result = await fixtureData.backend.run(fixtureData.context, ['add', fixtureData.spec], {});
    assert.equal(result.exitCode, 0, result.output);
    committed = true;
  } finally { transaction.finish(committed); }
  const manifest = JSON.parse(await readFile(join(fixtureData.dir, 'package.json')));
  assert.equal(manifest.dependencies[name], '1.2.3');
  const activePath = join(fixtureData.dir, '.plugin-manager/ohos/active.json');
  const active = JSON.parse(await readFile(activePath));
  const installed = join(fixtureData.dir, '.plugin-manager/ohos/generations', active.packages[name]);
  assert.equal((await import(pathToFileURL(join(installed, 'index.cjs')))).default, 42);
  const restarted = createIosPluginBackend();
  restarted.recoverProfile(fixtureData.dir);
  assert.deepEqual(JSON.parse(await readFile(activePath)), active);
  transaction = beginTransaction(fixtureData.dir);
  committed = false;
  try {
    const result = await restarted.run(fixtureData.context, ['remove', name], {});
    assert.equal(result.exitCode, 0, result.output);
    committed = true;
  } finally { transaction.finish(committed); }
  assert.deepEqual(JSON.parse(await readFile(join(fixtureData.dir, 'package.json'))).dependencies, {});
  assert.deepEqual(fixtureData.requests, []);
});

for (const [label, manifest, files] of [
  ['install scripts', { scripts: { install: 'touch should-not-exist' } }, {}],
  ['native addons', {}, { 'native.node': 'not a usable addon' }],
  ['path traversal', {}, { '../escape.txt': 'escape' }],
]) {
  test(`rejects ${label} without publishing a package`, async context => {
    const fixtureData = await fixture(context, manifest, files);
    const transaction = beginTransaction(fixtureData.dir);
    try {
      const result = await fixtureData.backend.run(fixtureData.context, ['add', fixtureData.spec], {});
      assert.equal(result.exitCode, 1, result.output);
      assert.deepEqual(JSON.parse(await readFile(join(fixtureData.dir, 'package.json'))).dependencies, {});
      assert.deepEqual(fixtureData.requests, []);
    } finally { transaction.finish(false); }
  });
}

test('refuses an archive staged for another profile', async context => {
  const first = await fixture(context);
  const second = await fixture(context);
  await assert.rejects(first.backend.view(first.dir, second.spec, { fields: ['name'] }), /导入目录/);
});

for (const available of [true, false]) {
  test(`local bundle registry dependencies ${available ? 'load after installation' : 'fail without publishing partial state'}`, async context => {
    const dependencyName = 'ios-fixture-dependency';
    const fixtureData = await fixture(context, { dependencies: { [dependencyName]: '^1.0.0' } },
      { 'with-dependency.mjs': `import value from '${dependencyName}'; export default value;` });
    const dependency = { name: dependencyName, version: '1.0.0', main: 'index.cjs' };
    const bytes = gzipSync(Buffer.concat([tarFile('package.json', JSON.stringify(dependency)),
      tarFile('index.cjs', 'module.exports = 73;'), Buffer.alloc(1024)]));
    const requests = [];
    const backend = createIosPluginBackend({ fetchImpl: async url => {
      requests.push(String(url));
      if (!available) return new Response('', { status: 404 });
      if (String(url).endsWith('.tgz')) return new Response(bytes);
      return Response.json({ 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': { ...dependency,
        dist: { tarball: 'https://fixture.invalid/dependency.tgz',
          integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64') } } } });
    } });
    const transaction = beginTransaction(fixtureData.dir);
    let committed = false;
    try {
      const result = await backend.run(fixtureData.context, ['add', fixtureData.spec], {});
      assert.equal(result.exitCode, available ? 0 : 1, result.output);
      committed = available;
    } finally { transaction.finish(committed); }
    assert.equal(requests.length, available ? 2 : 1);
    const manifest = JSON.parse(await readFile(join(fixtureData.dir, 'package.json')));
    if (available) {
      assert.equal(manifest.dependencies[name], '1.2.3');
      const active = JSON.parse(await readFile(join(fixtureData.dir, '.plugin-manager/ohos/active.json')));
      const installed = join(fixtureData.dir, '.plugin-manager/ohos/generations', active.packages[name]);
      assert.equal((await import(pathToFileURL(join(installed, 'with-dependency.mjs')))).default, 73);
    } else assert.deepEqual(manifest.dependencies, {});
  });
}

test('preserves registry support and rejects arbitrary local paths', () => {
  const backend = createIosPluginBackend();
  assert.equal(backend.accepts('some-plugin@1.2.3'), true);
  assert.equal(backend.accepts('/tmp/unknown.tgz'), false);
  assert.equal(backend.accepts('/tmp/.dsh-go-imports/import-own/package.tgz'), true);
});

test('the real plugin manager activates a local bundle and reloads it after restart', async context => {
  const { fixture: managerFixture, name: managerName } = await import('../ohos/plugin-package-harness.mjs');
  const platform = process.platform;
  const key = Symbol.for('dsh.go.ohos.plugins');
  const previous = globalThis[key];
  Object.defineProperty(process, 'platform', { value: 'openharmony' });
  try {
    const host = await managerFixture(context, {}, { requireOhos: false });
    globalThis[key] = createIosPluginBackend({ fetchImpl: async () => { throw new Error('No registry needed'); } });
    const imports = join(host.dir, '.dsh-go-imports', 'import-manager');
    await mkdir(imports, { recursive: true });
    const spec = join(imports, 'package.tgz');
    await writeFile(spec, gzipSync(Buffer.concat([
      tarFile('package.json', JSON.stringify({ name: managerName, version: '1.0.0', type: 'module',
        exports: { '.': './index.mjs', './package.json': './package.json' },
        dsh: { bundle: { patch: 'cordis.patch.yml' } } })),
      tarFile('cordis.patch.yml', '[]\n'), tarFile('index.mjs', toolSource('1.0.0')), Buffer.alloc(1024),
    ])));
    const inspection = await host.manager.inspect(spec);
    assert.equal(inspection.status, 'accepted', JSON.stringify(inspection));
    assert.equal(inspection.kind, 'tarball');
    const result = await host.manager.installBundle(spec, { enabled: true });
    assert.notEqual(result.application, 'failed', JSON.stringify(result));
    assert.equal(result.error, undefined, JSON.stringify(result));
    const installed = (await host.manager.listBundles()).find(bundle => bundle.name === managerName);
    assert.equal(installed?.installed, true);
    assert.equal(installed.enabled, true);
    await host.restartActive();
    const { runInstalledTool } = await import('../ohos/plugin-package-harness.mjs');
    await runInstalledTool(host.dir, '1.0.0');
  } finally {
    Object.defineProperty(process, 'platform', { value: platform });
    if (previous === undefined) delete globalThis[key];
    else globalThis[key] = previous;
  }
});
