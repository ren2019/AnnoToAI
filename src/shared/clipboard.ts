import type { PageExport } from './export';

export type ExportBundle = { data: PageExport; text: string; png: string };

export function copyBundle(bundle: Promise<ExportBundle>) {
  const image = bundle.then(async ({ png }) => (await fetch(png)).blob());
  const text = bundle.then(({ text }) => new Blob([text], { type: 'text/plain' }));
  if (!navigator.clipboard || typeof ClipboardItem === 'undefined') return Promise.reject(new Error('此页面不支持图文剪贴板'));
  // Call write before awaiting capture so Chromium can consume this click's activation.
  const write = navigator.clipboard.write([new ClipboardItem({ 'image/png': image, 'text/plain': text })]);
  void image.catch(() => undefined);
  void text.catch(() => undefined);
  return write;
}
