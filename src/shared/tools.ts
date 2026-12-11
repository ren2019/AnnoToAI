const tools = ['click', 'rect', 'arrow', 'callout', 'text', 'pair'] as const;
export type Tool = typeof tools[number];
export const defaultTool = 'callout';
export type DefaultTool = typeof defaultTool | 'click' | 'text';

export function isDefaultTool(value: unknown): value is DefaultTool {
  return value === defaultTool || value === 'click' || value === 'text';
}

export function isTool(value: unknown): value is Tool {
  return tools.some(tool => tool === value);
}
