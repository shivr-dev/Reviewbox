import { build } from 'esbuild';
await build({
  entryPoints: ['supabase/functions/review-studio/index.ts'],
  outfile: 'work/studio-edge.mjs',
  bundle: true,
  minify: true,
  target: 'es2022',
  platform: 'browser',
  format: 'esm',
});
