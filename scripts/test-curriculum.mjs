import { mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';

await mkdir('work', { recursive: true });
const output = 'work/curriculum-lifecycle.test.mjs';
await build({
  entryPoints: ['tests/curriculum-lifecycle.test.ts'],
  outfile: output,
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
});
const run = spawnSync(process.execPath, ['--import', 'fake-indexeddb/auto', '--test', output], { stdio: 'inherit' });
process.exitCode = run.status ?? 1;
