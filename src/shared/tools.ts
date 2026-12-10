const tools = ['click', 'rect', 'arrow', 'callout', 'text', 'pair'] as const;
export type Tool = typeof tools[number];
export const defaultTool = 'callout';

export function isTool(value: unknown): value is Tool {
  return tools.some(tool => tool === value);
}
