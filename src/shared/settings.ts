import { readAction, type AfterCopy } from './after-copy.ts';

export type Settings = {
  format: 'files' | 'zip';
  copyPath: boolean;
  afterCopy: AfterCopy;
};

export const defaults: Settings = { format: 'files', copyPath: false, afterCopy: { action: 'none' } };

export function readSettings(value: unknown): Settings {
  if (!value || typeof value !== 'object') return defaults;
  return {
    format: 'format' in value && value.format === 'zip' ? 'zip' : 'files',
    copyPath: 'copyPath' in value && value.copyPath === true,
    afterCopy: 'afterCopy' in value ? readAction(value.afterCopy) : defaults.afterCopy,
  };
}
