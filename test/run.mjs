// Runs every suite in turn; exits non-zero if any fails.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('.', import.meta.url));
let failed = 0;
for (const f of ['security.test.mjs', 'e2e.test.mjs', 'e2e-ai.test.mjs', 'e2e-providers.test.mjs', 'friends.test.mjs', 'grid.test.mjs', 'desk.test.mjs', 'desk-ai.test.mjs', 'desk-controls.test.mjs', 'fan.test.mjs', 'gpu.test.mjs', 'temps.test.mjs', 'remote-input.test.mjs', 'remote.test.mjs', 'artlookup.test.mjs', 'lyrics.test.mjs', 'hub-health.test.mjs', 'models.test.mjs', 'training.test.mjs', 'netaccounts.test.mjs']) {
  console.log(`\n=== ${f} ===`);
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', dir + f], { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}
console.log(failed ? `\n${failed} suite(s) failed` : '\nAll suites passed');
process.exit(failed ? 1 : 0);
