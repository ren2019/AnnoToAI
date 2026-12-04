import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const licenseName = /^(license|licence|copying|notice)([.-]|$)/i;

export function bundledLicenses() {
  return {
    name: 'annotoai-bundled-licenses',
    async generateBundle(_options, bundle) {
      const roots = new Set();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of chunk.moduleIds) {
          if (id.startsWith('\0')) continue;
          const [, root] = id.match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//) ?? [];
          if (root) roots.add(root);
        }
      }

      const notices = new Map();
      for (const root of roots) {
        const { name, version, license } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
        const key = `${name}@${version}`;
        if (notices.has(key)) continue;

        const files = (await readdir(root, { withFileTypes: true }))
          .filter(entry => entry.isFile() && licenseName.test(entry.name))
          .map(entry => entry.name)
          .sort();
        if (name === '@magpie-ui/react') files.push('LICENSES/Magpie-MIT.txt');
        const texts = await Promise.all(files.map(file => readFile(join(root, file), 'utf8')));
        if (!texts.length && key === 'react-remove-scroll-bar@2.3.8') {
          // The npm tarball omits the MIT license published in the upstream repository.
          texts.push(await readFile(new URL('../vendor/licenses/react-remove-scroll-bar-2.3.8.txt', import.meta.url), 'utf8'));
        }
        if (!texts.length) throw new Error(`Missing distribution license text for ${key}`);
        notices.set(key, `## ${key}${license ? ` (${license})` : ''}\n\n${texts.map(text => text.trim()).join('\n\n')}`);
      }
      const octicons = await readFile(new URL('../vendor/licenses/primer-octicons.txt', import.meta.url), 'utf8');
      notices.set('Primer Octicons', `## Primer Octicons (MIT)\n\nGitHub and issue icons from [Primer Octicons](https://github.com/primer/octicons/tree/3373ca66d742139a82ba6cac8e25bde287b79c15).\n\n${octicons.trim()}`);
      this.emitFile({
        type: 'asset',
        fileName: 'THIRD-PARTY-LICENSES.md',
        source: ['# Third-party licenses', ...[...notices].sort(([a], [b]) => a.localeCompare(b)).map(([, text]) => text)].join('\n\n') + '\n',
      });
    },
  };
}
