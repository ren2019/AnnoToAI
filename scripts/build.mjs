import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { bundledLicenses } from './bundled-licenses.mjs';

await rm('dist', { recursive: true, force: true });
await mkdir('dist');
for (const [name, entry] of Object.entries({
  content: 'src/overlay/index.tsx',
  background: 'src/background.ts',
})) {
  await build({
    configFile: false,
    publicDir: false,
    plugins: name === 'content' ? [bundledLicenses()] : [],
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      target: 'chrome120',
      rollupOptions: {
        onwarn(warning, warn) {
          if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning);
        },
      },
      emptyOutDir: false,
      lib: { entry, name: 'AnnoToAI', formats: ['iife'], fileName: () => name + '.js' },
    },
  });
}
const bytes = gzipSync(await readFile('dist/content.js')).length;
if (bytes > 130000) throw new Error(`content.js gzip ${bytes} exceeds 130,000 bytes`);
console.log(`content.js gzip: ${bytes} bytes / 130,000`);
await cp('manifest.json', 'dist/manifest.json');
await cp('node_modules/@magpie-ui/react/LICENSES/Magpie-MIT.txt', 'dist/Magpie-MIT.txt');
