import { t } from './i18n.ts';
import type { Draft } from './drafts';
import type { PageExport } from './export';

export type Shot = { url: string; revision: string; png: string; data: PageExport };
export type MissingShot = { url: string; title: string; state: 'missing' | 'outdated' };
export type ExportSelection = { type: 'missing'; pages: MissingShot[] } | { type: 'ready'; shots: Shot[] };

export function selectShots(drafts: Draft[], shots: Shot[]): ExportSelection {
  const byUrl = new Map(shots.map(shot => [shot.url, shot]));
  const pages: MissingShot[] = [];
  const ready: Shot[] = [];
  for (const { url, title, revision } of drafts) {
    const shot = byUrl.get(url);
    if (shot?.revision === revision) ready.push(shot);
    else pages.push({ url, title, state: shot ? 'outdated' : 'missing' });
  }
  return pages.length ? { type: 'missing', pages } : { type: 'ready', shots: ready };
}

let database: Promise<IDBDatabase> | undefined;

function openShots() {
  if (database) return database;
  database = new Promise((resolve, reject) => {
    const request = indexedDB.open('annotoai', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('shots', { keyPath: 'url' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function write(action: (store: IDBObjectStore) => void) {
  const db = await openShots();
  const tx = db.transaction('shots', 'readwrite');
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error(t('shotFailed')));
    action(tx.objectStore('shots'));
  });
}

export async function readShots(urls: string[]) {
  const db = await openShots();
  const store = db.transaction('shots').objectStore('shots');
  const results: (Shot | undefined)[] = await Promise.all(urls.map(url => requestResult(store.get(url))));
  return results.filter(shot => shot !== undefined);
}

export function putShot(shot: Shot) {
  return write(store => { store.put(shot); });
}

export function deleteShot(url: string) {
  return write(store => { store.delete(url); });
}
