import { documentSize } from '../overlay/canvas';

export type Environment = {
  engine: 'blink';
  browser: { name: string; version: string };
  os: string;
  dpr: number;
  zoom: number;
  viewport: { width: number; height: number };
  document: { width: number; height: number };
  scrollX: number;
  scrollY: number;
  mode: 'document' | 'viewport';
  extensionVersion: string;
};

export function environment(mode: Environment['mode'], zoom: number): Environment {
  const ua = navigator.userAgent;
  const edge = ua.match(/Edg(?:A|iOS)?\/([\d.]+)/);
  const chromeVersion = ua.match(/(?:Chrome|Chromium)\/([\d.]+)/);
  const os = ua.match(/\(([^)]+)\)/)?.[1] ?? 'Unknown';
  return {
    engine: 'blink',
    browser: { name: edge ? 'Edge' : 'Chromium', version: edge?.[1] ?? chromeVersion?.[1] ?? 'unknown' },
    os,
    dpr: devicePixelRatio,
    zoom,
    viewport: { width: innerWidth, height: innerHeight },
    document: documentSize(),
    scrollX,
    scrollY,
    mode,
    extensionVersion: chrome.runtime.getManifest().version,
  };
}
