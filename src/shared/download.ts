import { t } from './i18n.ts';
import { json, markdown, pagesJson, pagesMarkdown, shotFilename } from './export.ts';
import type { CapturedPage } from './export-session';
import { storeZip } from './zip.ts';

export type DownloadFile = { name: string; url: string };
export type SaveRequest = { type: 'save'; files: DownloadFile[]; format: 'files' | 'zip' };

export function exportDirectory(date: Date, suffix: string) {
  const local = new Date(date.valueOf() - date.getTimezoneOffset() * 60000).toISOString();
  const time = local.slice(11, 23).replace(/[:.]/g, '');
  return `AnnoToAI/${local.slice(0, 10)}_${time}-${suffix}`;
}

function dataUrl(text: string, mime: string) {
  return `data:${mime};charset=utf-8,${encodeURIComponent(text)}`;
}

function bundleFiles({ png, data }: CapturedPage): DownloadFile[] {
  return [
    { name: data.image, url: png },
    { name: 'changes.md', url: dataUrl(markdown(data), 'text/markdown') },
    { name: 'changes.json', url: dataUrl(json(data), 'application/json') },
  ];
}

export function exportFiles(shots: CapturedPage[]): DownloadFile[] {
  if (shots.length === 1) return bundleFiles(shots[0]);
  const pages = shots.map((shot, index) => ({ ...shot.data, image: shotFilename(index, shot.data.page.url) }));
  return [
    ...shots.map((shot, index) => ({ name: pages[index].image, url: shot.png })),
    { name: 'changes.md', url: dataUrl(pagesMarkdown(pages), 'text/markdown') },
    { name: 'changes.json', url: dataUrl(pagesJson(pages), 'application/json') },
  ];
}

export async function pack(files: DownloadFile[]): Promise<DownloadFile> {
  const entries = await Promise.all(files.map(async ({ name, url }) => ({
    name, bytes: new Uint8Array(await (await fetch(url)).arrayBuffer()),
  })));
  const bytes = storeZip(entries);
  let base64 = '';
  // Multiples of three keep each chunk free of intermediate base64 padding.
  const chunkSize = 24 * 1024;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    base64 += btoa(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return { name: 'pack.zip', url: 'data:application/zip;base64,' + base64 };
}

export function dirname(path: string) {
  return path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')));
}

async function completed(id: number) {
  const deadline = Date.now() + 45_000;
  do {
    const [item] = await chrome.downloads.search({ id });
    if (item?.state === 'complete' && item.exists && item.filename) return item.filename;
    if (!item || item.state === 'interrupted') throw new Error(item?.error ? t('downloadInterruptedDetail', item.error) : t('downloadInterrupted'));
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error(t('downloadTimeout'));
}

export async function downloadFiles(request: SaveRequest, verify: () => Promise<void>) {
  const directory = exportDirectory(new Date(), crypto.randomUUID().slice(0, 8));
  const files = request.format === 'zip' ? [await pack(request.files)] : request.files;
  await verify();
  const ids: number[] = [];
  const paths: string[] = [];
  try {
    for (const file of files) {
      const id = await chrome.downloads.download({
        url: file.url, filename: directory + '/' + file.name, conflictAction: 'uniquify', saveAs: false,
      });
      ids.push(id);
      paths.push(await completed(id));
    }
    await verify();
    const first = paths[0];
    const folder = dirname(first);
    if (!folder || paths.some(path => dirname(path) !== folder)) throw new Error(t('downloadFolders'));
    return request.format === 'zip' ? first : folder;
  } catch (error) {
    await Promise.all(ids.map(async id => {
      await chrome.downloads.cancel(id).catch(() => undefined);
      await chrome.downloads.removeFile(id).catch(() => undefined);
    }));
    throw error;
  }
}
