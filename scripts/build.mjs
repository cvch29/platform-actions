import { existsSync, rmSync } from 'node:fs';
import { relative } from 'node:path';

import { build } from 'esbuild';

const entry = 'src/main.ts';
if (!existsSync(entry)) throw new Error(`No existe ${entry} en ${process.cwd()}`);

rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: [entry],
  outfile: 'dist/index.mjs',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  minifyWhitespace: true,
  minifySyntax: true,
  keepNames: true,
  legalComments: 'none',
  logLevel: 'warning',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
console.log(`${relative(new URL('..', import.meta.url).pathname, process.cwd())}/dist/index.mjs`);
