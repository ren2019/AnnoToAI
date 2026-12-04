import { t } from './i18n.ts';
import { json, pagesJson, pagesMarkdown, shotFilename } from './export.ts';
import type { ExportBundle } from './clipboard';
import type { Shot } from './shots';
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

export function bundleFiles({ png, data, text }: ExportBundle): DownloadFile[] {
  return [
    { name: data.image, url: png },
    { name: 'changes.md', url: dataUrl(text, 'text/markdown') },
    { name: 'changes.json', url: dataUrl(json(data), 'application/json') },
  ];
}

export function multiFiles(shots: Shot[]): DownloadFile[] {
  const pages = shots.map((shot, index) => ({ ...shot.data, image: shotFilename(index, shot.url) }));
  return [
    ...shots.map((shot, index) => ({ name: pages[index].image, url: shot.png })),
    { name: 'changes.md', url: dataUrl(pagesMarkdown(pages), 'text/markdown') },
    { name: 'changes.json', url: dataUrl(pagesJson(pages), 'application/json') },
  ];
}

export function isSaveRequest(input: unknown): input is SaveRequest {
  return !!input && typeof input === 'object' && 'type' in input && input.type === 'save' &&
    'format' in input && (input.format === 'files' || input.format === 'zip') &&
    'files' in input && Array.isArray(input.files) && input.files.length >= 1 && input.files.length <= 65535 &&
    input.files.every((file: unknown) => !!file && typeof file === 'object' &&
      'name' in file && typeof file.name === 'string' && /^[\w.-]+\.(png|md|json)$/.test(file.name) &&
      'url' in file && typeof file.url === 'string' && /^data:(image\/png;base64,|text\/markdown;charset=utf-8,|application\/json;charset=utf-8,)/.test(file.url));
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

export async function downloadFiles(request: SaveRequest) {
  const directory = exportDirectory(new Date(), crypto.randomUUID().slice(0, 8));
  const files = request.format === 'zip' ? [await pack(request.files)] : request.files;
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
