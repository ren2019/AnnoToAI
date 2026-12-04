import { t } from './i18n.ts';
import type { PageExport } from './export';

export type ExportBundle = { data: PageExport; text: string; png: string };

export async function copyBundle(bundle: Promise<ExportBundle>) {
  if (!navigator.clipboard || typeof ClipboardItem === 'undefined') throw new Error(t('clipboardUnavailable'));
  const image = bundle.then(async ({ png }) => (await fetch(png)).blob());
  const text = bundle.then(({ text }) => new Blob([text], { type: 'text/plain' }));
  // Call write before awaiting capture so Chromium can consume this click's activation.
  void image.catch(() => undefined);
  void text.catch(() => undefined);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': image, 'text/plain': text })]);
}

export function writeText(text: string, container: HTMLElement) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  // Unsecured HTTP pages do not expose the async Clipboard API.
  const input = document.createElement('textarea');
  input.value = text;
  input.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
  container.append(input);
  try {
    input.select();
    if (!document.execCommand('copy')) throw new Error(t('clipboardDenied'));
    return Promise.resolve();
  } finally {
    input.remove();
  }
}

export async function copyWhenReady(text: Promise<string>) {
  if (!navigator.clipboard || typeof ClipboardItem === 'undefined') throw new Error(t('delayedPathUnavailable'));
  const value = text.then(path => new Blob([path], { type: 'text/plain' }));
  void value.catch(() => undefined);
  await navigator.clipboard.write([new ClipboardItem({ 'text/plain': value })]);
}
