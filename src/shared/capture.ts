import { t } from './i18n.ts';
export async function retryCapture<T>(run: () => Promise<T>, wait = () => new Promise(resolve => setTimeout(resolve, 650))) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt === 3 || !/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND|too many capture/i.test(String(error))) throw error;
      await wait();
    }
  }
}

export const maxPixelBytes = 100_000_000;
export const maxEdge = 2048;

export function checkPixelBytes(width: number, height: number) {
  if (!Number.isFinite(width * height) || width < 1 || height < 1 || width * height * 4 > maxPixelBytes) {
    throw new Error(t('pixelLimit'));
  }
}

export function pngBudget(width: number, height: number) {
  return Math.round(Math.min(2_000_000, Math.max(600_000, width * height * 0.6)));
}

export function outputSize(width: number, height: number, scale = 1) {
  const ratio = Math.min(1, maxEdge / Math.max(width, height)) * scale;
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
}

export async function fitPng(png: string) {
  const blob = await (await fetch(png)).blob();
  const header = new DataView(await blob.slice(0, 24).arrayBuffer());
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  checkPixelBytes(width, height);
  const cap = outputSize(width, height);
  const budget = pngBudget(cap.width, cap.height);
  if (Math.max(width, height) <= maxEdge && blob.size <= budget) return png;

  const image = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  try {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error(t('resizeShotFailed'));
    let scale = 1;
    for (let round = 0; round <= 3; round++) {
      const size = outputSize(width, height, scale);
      canvas.width = size.width;
      canvas.height = size.height;
      ctx.drawImage(image, 0, 0, size.width, size.height);
      const encoded = canvas.toDataURL('image/png');
      const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
      const bytes = (encoded.length - 'data:image/png;base64,'.length) * 3 / 4 - padding;
      if (bytes <= budget) return encoded;
      if (scale <= 0.5) break;
      scale = Math.max(0.5, scale * Math.sqrt(budget / bytes) * 0.98);
    }
    throw new Error(t('imageBudget'));
  } finally {
    image.close();
    canvas.width = canvas.height = 0;
  }
}
