import { readAction, type AfterCopy } from './after-copy.ts';

export type ToolbarPosition = { kind: 'top' | 'bottom' } | { kind: 'floating'; x: number; y: number };

export type Settings = {
  format: 'files' | 'zip';
  copyPath: boolean;
  afterCopy: AfterCopy;
  toolbarPosition: ToolbarPosition;
};

export const defaults: Settings = {
  format: 'files', copyPath: false, afterCopy: { action: 'none' }, toolbarPosition: { kind: 'bottom' },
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

export function readSettings(value: unknown): Settings {
  if (!value || typeof value !== 'object') return defaults;
  return {
    format: 'format' in value && value.format === 'zip' ? 'zip' : 'files',
    copyPath: 'copyPath' in value && value.copyPath === true,
    afterCopy: 'afterCopy' in value ? readAction(value.afterCopy) : defaults.afterCopy,
    toolbarPosition: 'toolbarPosition' in value ? readToolbarPosition(value.toolbarPosition) : defaults.toolbarPosition,
  };
}
