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
        if (!files.length) throw new Error(`Missing distribution license text for ${key}`);

        const texts = await Promise.all(files.map(file => readFile(join(root, file), 'utf8')));
        notices.set(key, `## ${key}${license ? ` (${license})` : ''}\n\n${texts.map(text => text.trim()).join('\n\n')}`);
      }
      this.emitFile({
        type: 'asset',
        fileName: 'THIRD-PARTY-LICENSES.md',
        source: ['# Third-party licenses', ...[...notices].sort(([a], [b]) => a.localeCompare(b)).map(([, text]) => text)].join('\n\n') + '\n',
      });
    },
  };
}
