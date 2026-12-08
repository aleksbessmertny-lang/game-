// Собирает пробный пульт в один файл dist/demo/index.html: пульт и правила вместе,
// «сервер» работает прямо в странице. Такой файл можно открыть на телефоне без сервера.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = await build({
  entryPoints: [join(ROOT, 'tools/demo/entry.js')],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  minify: true,
  write: false,
});
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync(join(ROOT, 'public/style.css'), 'utf8');
const html = readFileSync(join(ROOT, 'public/index.html'), 'utf8')
  .replace('<link rel="stylesheet" href="style.css">', `<style>${css}</style>`)
  .replace(/\s*<script async src="https:\/\/telegram.org[^>]*><\/script>/, '')
  .replace('<title>Каменный Предел — пульт</title>', '<title>Каменный Предел — пробный пульт</title>\n  <meta name="claude:search" content="Пробный пульт стратегии про деревянный замок: ресурсы, план замка по клеткам, очередь стройки и набеги с записью боя. Игрок собирает урожай, ставит улучшения и получает предупреждение о набеге. Тёмная страница для телефона, в духе браузерных стратегий.">')
  .replace('<script type="module" src="app.js"></script>', () => `<script>${js}</script>`);
mkdirSync(join(ROOT, 'dist/demo'), { recursive: true });
writeFileSync(join(ROOT, 'dist/demo/index.html'), html);
console.log('Готово: dist/demo/index.html', Math.round(html.length / 1024), 'КБ');
