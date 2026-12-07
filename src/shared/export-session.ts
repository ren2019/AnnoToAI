import type { Draft } from './drafts';
import type { PageExport } from './export';

export type DraftRef = Pick<Draft, 'url' | 'revision'>;
export type CapturedPage = { png: string; data: PageExport };
export type ExportResult =
  | { type: 'saved'; path: string }
  | { type: 'page-failed'; url: string; title: string; reason: string };

export type PrepareCapture = { type: 'prepare-export-capture'; id: string; draft: Draft; zoom: number };
export type VerifyCapture = { type: 'verify-export-capture'; id: string; png: string; zoom: number };
export type FinishCapture = { type: 'finish-export-capture'; id: string };

export function isDraftSelection(value: unknown): value is DraftRef[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 65533 &&
    value.every((page: unknown) => !!page && typeof page === 'object' &&
      'url' in page && typeof page.url === 'string' &&
      'revision' in page && typeof page.revision === 'string') &&
    new Set(value.map(page => page.url)).size === value.length;
}
