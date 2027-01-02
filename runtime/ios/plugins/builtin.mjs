import { existsSync } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { initProfile, readProfileManifest, resolveProfileDir } from '@deepseek-ai/dsh-app-boot';
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles';
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write';
import { startBuiltinCompression } from './compression.mjs';

export async function prepareBuiltinPlugins() {
  await startBuiltinCompression();
  const dir = resolveProfileDir('web');
  await mkdir(dir, { recursive: true });
  const path = join(dir, 'package.json');
  await withFileLock(path, async () => {
    if (!existsSync(path)) initProfile(dir, PROFILE_TEMPLATES.web.bundles);
    const manifest = readProfileManifest('dsh-go-ios', dir);
    const bundles = manifest.dsh?.profile?.bundles ?? [];
    if (!Array.isArray(bundles)) throw new Error('iOS profile bundles must be an array');
    // Seed once: a later deselection belongs to the user, including after reboot.
    if (manifest.dshGoBuiltinCompression === true) return;
    if (!bundles.includes('billion-context')) {
      manifest.dsh = { ...manifest.dsh, profile: { ...manifest.dsh?.profile, bundles: [...bundles, 'billion-context'] } };
    }
    manifest.dshGoBuiltinCompression = true;
    await writeFileAtomic(path, JSON.stringify(manifest, null, 2) + '\n', { mode: (await stat(path)).mode & 0o777 });
  });
}
