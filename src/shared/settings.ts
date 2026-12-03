export type Settings = { format: 'files' | 'zip' };
export const defaults: Settings = { format: 'files' };

export function readSettings(value: unknown): Settings {
  if (typeof value === 'object' && value && 'format' in value && value.format === 'zip') return { format: 'zip' };
  return defaults;
}
