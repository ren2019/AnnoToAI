import type { Rect } from './annotations.ts';
import { readAction, type AfterCopy } from './after-copy.ts';
import { defaultTool, isDefaultTool, type DefaultTool } from './tools.ts';

export type ToolbarPosition = { kind: 'top' | 'bottom' } | { kind: 'floating'; x: number; y: number };

export type Settings = {
  format: 'files' | 'zip';
  copyPath: boolean;
  afterCopy: AfterCopy;
  toolbarPosition: ToolbarPosition;
  sidebarLayout: Rect | null;
  annotationColor: string;
  defaultTool: DefaultTool;
};

export const defaults: Settings = {
  format: 'files', copyPath: false, afterCopy: { action: 'none' }, toolbarPosition: { kind: 'bottom' },
  sidebarLayout: null, annotationColor: '#e8404a', defaultTool,
};

function readToolbarPosition(value: unknown): ToolbarPosition {
  if (value && typeof value === 'object' && 'kind' in value) {
    if (value.kind === 'top') return { kind: 'top' };
    if (value.kind === 'floating' && 'x' in value && 'y' in value &&
        typeof value.x === 'number' && value.x >= 0 && value.x <= 1 &&
        typeof value.y === 'number' && value.y >= 0 && value.y <= 1) {
      return { kind: 'floating', x: value.x, y: value.y };
    }
  }
  return defaults.toolbarPosition;
}

function readSidebarLayout(value: unknown): Rect | null {
  if (!value || typeof value !== 'object' || !('x' in value && 'y' in value && 'w' in value && 'h' in value)) return null;
  const { x, y, w, h } = value;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof w !== 'number' || typeof h !== 'number' ||
      ![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0) return null;
  return { x, y, w, h };
}

export function readSettings(value: unknown): Settings {
  if (!value || typeof value !== 'object') return defaults;
  return {
    format: 'format' in value && value.format === 'zip' ? 'zip' : 'files',
    copyPath: 'copyPath' in value && value.copyPath === true,
    afterCopy: 'afterCopy' in value ? readAction(value.afterCopy) : defaults.afterCopy,
    toolbarPosition: 'toolbarPosition' in value ? readToolbarPosition(value.toolbarPosition) : defaults.toolbarPosition,
    sidebarLayout: 'sidebarLayout' in value ? readSidebarLayout(value.sidebarLayout) : null,
    annotationColor: 'annotationColor' in value && typeof value.annotationColor === 'string' && /^#[0-9a-f]{6}$/i.test(value.annotationColor)
      ? value.annotationColor.toLowerCase() : defaults.annotationColor,
    defaultTool: 'defaultTool' in value && isDefaultTool(value.defaultTool) ? value.defaultTool : defaults.defaultTool,
  };
}
