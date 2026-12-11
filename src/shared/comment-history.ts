export const commentHistoryKey = 'commentHistory';
export const commentHistoryClearedKey = 'commentHistoryCleared';

export type CommentHistory = { entries: string[]; cleared: boolean };

export const commentMaxLength = 500;
const historyLimit = 20;

export function isReusableComment(value: unknown): value is string {
  return typeof value === 'string' && value.length <= commentMaxLength && value.trim().length > 0;
}

export function recentComments(values: unknown[]) {
  return [...new Set(values.filter(isReusableComment))].slice(0, historyLimit);
}
