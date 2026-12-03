import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dirname, exportDirectory, isSaveRequest, pack } from '../src/shared/download.ts';
import { crc32 } from '../src/shared/zip.ts';

test('the store ZIP preserves all bytes and CRC for small, 2 MiB and 6 MiB payloads', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'annotoai-zip-'));
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  for (const size of [20, 2 * 1024 ** 2, 6 * 1024 ** 2]) {
    const image = Buffer.alloc(size, 0xe8);
    const files = [
      { name: 'shot.png', url: 'data:image/png;base64,' + image.toString('base64') },
      { name: 'changes.md', url: 'data:text/markdown;charset=utf-8,' + encodeURIComponent('① 改标题\n') },
      { name: 'changes.json', url: 'data:application/json;charset=utf-8,%7B%7D' },
    ];
    const archive = await pack(files);
    const path = join(dir, 'pack.zip');
    await writeFile(path, Buffer.from(archive.url.split(',')[1], 'base64'));
    assert.match(execFileSync('unzip', ['-t', path], { encoding: 'utf8' }), /No errors detected/);
    assert.deepEqual(execFileSync('unzip', ['-Z1', path], { encoding: 'utf8' }).trim().split('\n'), files.map(file => file.name));
    for (const file of files) {
      const restored = execFileSync('unzip', ['-p', path, file.name], { maxBuffer: 8 * 1024 ** 2 });
      assert.deepEqual(restored, Buffer.from(await (await fetch(file.url)).arrayBuffer()));
    }
  }
});

test('download names are scoped and directory paths cover macOS/Linux and Windows', () => {
  assert.match(exportDirectory(new Date('2026-12-03T14:05:00Z'), 'id'), /^AnnoToAI\/2026-12-\d\d_\d{9}-id$/);
  assert.equal(dirname('/tmp/AnnoToAI/session/shot.png'), '/tmp/AnnoToAI/session');
  assert.equal(dirname('C:\\Downloads\\session\\shot.png'), 'C:\\Downloads\\session');
  assert.equal(isSaveRequest({ type: 'save', format: 'files', files: [{ name: '../shot.png', url: 'data:image/png;base64,eA==' }] }), false);
});
