// Empacota a interface em build/web (usada pelo APK e pelos testes de UI).
import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';

await rm('build/web', { recursive: true, force: true });
await mkdir('build/web', { recursive: true });
await build({
  entryPoints: ['src/ui/app.js'],
  outfile: 'build/web/app.js',
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'chrome80',
  legalComments: 'linked',
});
for (const file of ['index.html', 'app.css', 'logo.svg']) await cp(`src/ui/${file}`, `build/web/${file}`);
for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) await cp(file, `build/web/${file}`);
console.log('Interface gerada em build/web');
