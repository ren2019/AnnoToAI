import type { Annotation } from './annotations';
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
  if (!value || typeof value !== 'object') return false;
  return 'url' in value && typeof value.url === 'string' &&
    'title' in value && typeof value.title === 'string' &&
    'revision' in value && typeof value.revision === 'string' &&
    'updatedAt' in value && typeof value.updatedAt === 'string' &&
    'env' in value && !!value.env && typeof value.env === 'object' &&
    'items' in value && Array.isArray(value.items) && value.items.length > 0;
}

export async function readDraft(url: string) {
  const key = draftKey(url);
  const value: unknown = (await chrome.storage.local.get(key))[key];
  return isDraft(value) && value.url === url ? value : undefined;
}

export function writeDraft(draft: Draft) {
  const key = draftKey(draft.url);
  return draft.items.length ? chrome.storage.local.set({ [key]: draft }) : chrome.storage.local.remove(key);
}

export async function allDrafts() {
  return sortedDrafts(await chrome.storage.local.get(null));
}
