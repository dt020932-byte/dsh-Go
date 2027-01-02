import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('initializes the real web profile with bili enabled and an owned in-process listener', async t => {
  const home = await mkdtemp(join(tmpdir(), 'ios-builtin-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', 
    'import assert from "node:assert/strict";'+
    'import { readFile, writeFile } from "node:fs/promises";'+
    'import { prepareBuiltinPlugins } from "./runtime/ios/plugins/builtin.mjs";'+
    'import { resolveProfileDir, loadProfile, createRuntimeResolution } from "@deepseek-ai/dsh-app-boot";'+
    'import { planNativeDsh } from "billion-context";'+
    'await prepareBuiltinPlugins();'+
    'const path = resolveProfileDir("web") + "/package.json";'+
    'const manifest = JSON.parse(await readFile(path));'+
    'assert.equal(manifest.dsh.profile.bundles.filter(x => x === "billion-context").length, 1);'+
    'manifest.custom = "preserved"; await writeFile(path, JSON.stringify(manifest));'+
    'await prepareBuiltinPlugins();'+
    'assert.equal(JSON.parse(await readFile(path)).custom, "preserved");'+
    'const plan = planNativeDsh(process.env);'+
    'assert.equal(plan.mode, "attach");'+
    'assert.equal(new URL(plan.attachOrigin).hostname, "127.0.0.1");'+
    'const health = await fetch(plan.attachOrigin + "/__bili/health", {signal: AbortSignal.timeout(20000)});'+
    'assert.equal(health.status, 200, await health.text());'+
    'assert.equal(planNativeDsh({...process.env, BILLION_CONTEXT_PLUGIN: "0"}).mode, "off");'+
    'const profile = loadProfile("dsh", "web", process.cwd()+"/node_modules/@deepseek-ai/dsh/package.json", process.env.DSH_HOME);'+
    'assert.ok(profile.layers.some(layer => layer.packageName === "billion-context"), JSON.stringify(profile.skippedBundles));'+
    'const resolution = await createRuntimeResolution({installAnchor: process.cwd()+"/node_modules/@deepseek-ai/dsh/package.json", profile, home: process.env.DSH_HOME});'+
    'assert.ok(resolution.entries.some(x => x.name === "billion-context"), "builtin must be importable in the running Host");'+
    'const selected = JSON.parse(await readFile(path));'+
    'selected.dsh.profile.bundles = selected.dsh.profile.bundles.filter(x => x !== "billion-context");'+
    'await writeFile(path, JSON.stringify(selected));'+
    'await prepareBuiltinPlugins();'+
    'assert.ok(!JSON.parse(await readFile(path)).dsh.profile.bundles.includes("billion-context"));'
  ], { cwd: process.env.DSH_PREFIX, env: {
    ...process.env, DSH_HOME: home, BILI_DSH_INLINE: undefined,
    XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data'),
    XDG_STATE_HOME: join(home, 'state'), XDG_CACHE_HOME: join(home, 'cache'),
  }, encoding: 'utf8', timeout: 30000 });
  assert.equal(run.status, 0, run.stderr + run.stdout);
});
