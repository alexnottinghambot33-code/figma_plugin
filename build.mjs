import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';

const watch = process.argv.includes('--watch');

// 1. Bundle plugin.ts → dist/plugin.js (Figma sandbox, no DOM)
const pluginCtx = await esbuild.context({
  entryPoints: ['src/plugin.ts'],
  bundle: true,
  outfile: 'dist/plugin.js',
  format: 'iife',
  target: 'es6',
  platform: 'neutral',
});

// 2. Bundle main.ts → dist/main.js (UI code)
const uiCtx = await esbuild.context({
  entryPoints: ['src/main.ts'],
  bundle: true,
  outfile: 'dist/main.js',
  format: 'iife',
  target: 'es2017',
  platform: 'browser',
});

async function buildAll() {
  await pluginCtx.rebuild();
  await uiCtx.rebuild();

  // 3. Read index.html and inline the bundled JS
  let html = fs.readFileSync('index.html', 'utf8');
  const js = fs.readFileSync('dist/main.js', 'utf8');

  // Remove the script tag that loads src/main.ts
  html = html.replace(/<script[^>]*src="[^"]*main\.ts"[^>]*><\/script>/i, '');
  // Inject bundled JS before </body>
  html = html.replace('</body>', `<script>
try {
${js}
} catch(e) {
  document.body.innerHTML = '<pre style="color:red;padding:12px;font-size:11px">INIT ERROR: ' + e.message + '\\n' + e.stack + '</pre>';
}
</script>\n</body>`);

  fs.mkdirSync('dist', { recursive: true });
  fs.writeFileSync('dist/ui.html', html);
  console.log('Built dist/plugin.js and dist/ui.html');
}

await buildAll();

if (watch) {
  console.log('Watching for changes...');
  // Simple watch using esbuild's watch + rebuild
  const chokidar = await import('chokidar').catch(() => null);
  if (chokidar) {
    chokidar.default.watch(['src/**/*.ts', 'index.html']).on('change', async () => {
      try { await buildAll(); } catch (e) { console.error(e); }
    });
  } else {
    console.log('Install chokidar for watch mode, or just re-run build.');
    process.exit(0);
  }
} else {
  await pluginCtx.dispose();
  await uiCtx.dispose();
}
