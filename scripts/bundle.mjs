// Empacota a interface em build/web (usada pelo APK e pelos testes de UI).
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm } from 'node:fs/promises';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
await rm('build/web', { recursive: true, force: true });
await mkdir('build/web', { recursive: true });
await build({
  entryPoints: ['src/ui/app.js'],
  outfile: 'build/web/app.js',
  bundle: true,
  define: { __APP_VERSION__: JSON.stringify(version) },
  minify: true,
  format: 'iife',
  target: 'chrome80',
  legalComments: 'linked',
});
for (const file of ['index.html', 'app.css', 'logo.svg']) await cp(`src/ui/${file}`, `build/web/${file}`);
for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) await cp(file, `build/web/${file}`);
console.log('Interface gerada em build/web');
