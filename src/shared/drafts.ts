import { newId, type Annotation } from './annotations.ts';
import type { Environment } from './env';

const prefix = 'draft:';
export type Draft = {
  url: string;
  title: string;
  revision: string;
  updatedAt: string;
  env: Environment;
  items: Annotation[];
};

export type DraftDeletion = { url: string; ids: string[] };

export function draftKey(url: string) {
  return prefix + url;
}

export function sortedDrafts(data: Record<string, unknown>) {
  return Object.entries(data).flatMap(([key, value]) => {
    if (!key.startsWith(prefix) || !isDraft(value) || key !== draftKey(value.url)) return [];
    return [value];
  }).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.url.localeCompare(b.url));
}

export function isDraft(value: unknown): value is Draft {
  return isDraftWrite(value) && value.items.length > 0;
}

export function isDraftWrite(value: unknown): value is Draft {
  if (!value || typeof value !== 'object') return false;
  return 'url' in value && typeof value.url === 'string' &&
    'title' in value && typeof value.title === 'string' &&
    'revision' in value && typeof value.revision === 'string' &&
    'updatedAt' in value && typeof value.updatedAt === 'string' &&
    'env' in value && !!value.env && typeof value.env === 'object' &&
    'items' in value && Array.isArray(value.items);
}

export async function readDraft(url: string) {
  const key = draftKey(url);
  const value: unknown = (await chrome.storage.local.get(key))[key];
  return isDraft(value) && value.url === url ? value : undefined;
}

function writeDraft(draft: Draft) {
  const key = draftKey(draft.url);
  return draft.items.length ? chrome.storage.local.set({ [key]: draft }) : chrome.storage.local.remove(key);
}

export async function allDrafts() {
  return sortedDrafts(await chrome.storage.local.get(null));
}

let draftWrites = Promise.resolve();

function serializeDraftWrite<T>(task: () => Promise<T>) {
  const write = draftWrites.then(task);
  draftWrites = write.then(() => undefined, () => undefined);
  return write;
}

export function saveDraft(draft: Draft, previous: string | undefined, removed: string[], added: string[], changed: string[]) {
  return serializeDraftWrite(async () => {
    const stored = await readDraft(draft.url);
    if (stored?.revision === previous) {
      await writeDraft(draft);
      return false;
    }
    const updates = new Map(draft.items.map(item => [item.id, item]));
    const deleted = new Set(removed);
    const edits = new Set(changed);
    const existing = stored?.items ?? [];
    const items = existing.filter(item => !deleted.has(item.id)).map(item => edits.has(item.id) ? updates.get(item.id) ?? item : item);
    const ids = new Set(items.map(item => item.id));
    for (const id of added) {
      const item = updates.get(id);
      if (item && !ids.has(id)) items.push(item);
    }
    await writeDraft({ ...draft, revision: newId(), items });
    return true;
  });
}

export function deleteDraftAnnotations(pages: DraftDeletion[]) {
  return serializeDraftWrite(async () => {
    const keys = pages.map(page => draftKey(page.url));
    const stored = await chrome.storage.local.get(keys);
    const updated: Record<string, Draft> = {};
    const emptied = [];
    for (const page of pages) {
      const key = draftKey(page.url);
      const draft = stored[key];
      if (!isDraft(draft)) continue;
      const ids = new Set(page.ids);
      const items = draft.items.filter(item => !ids.has(item.id));
      if (items.length === draft.items.length) continue;
      if (items.length) updated[key] = { ...draft, revision: newId(), updatedAt: new Date().toISOString(), items };
      else emptied.push(key);
    }
    if (Object.keys(updated).length) await chrome.storage.local.set(updated);
    if (emptied.length) await chrome.storage.local.remove(emptied);
  });
}
