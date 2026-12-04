import { t } from './i18n.ts';
export const actionOptions = {
  none: t('actionNone'),
  tab: t('actionTab'),
  scheme: t('actionScheme'),
  shortcuts: t('actionShortcuts'),
};

export type AfterCopy =
  | { action: 'none' }
  | { action: 'tab' | 'scheme' | 'shortcuts'; target: string };

export function readAction(value: unknown): AfterCopy {
  if (!value || typeof value !== 'object' || !('action' in value)) return { action: 'none' };
  const { action } = value;
  if (action !== 'tab' && action !== 'scheme' && action !== 'shortcuts') return { action: 'none' };
  return { action, target: 'target' in value && typeof value.target === 'string' ? value.target : '' };
}

export function actionTarget(config: AfterCopy) {
  if (config.action === 'none') return null;
  const target = config.target.trim();
  if (!target || target.length > 2048 || /[\u0000-\u001f]/.test(target)) return null;
  if (config.action === 'tab') {
    if (!/^https?:\/\/(?:\*\.)?[a-z\d.-]+(?::\d+)?(?:[/?#]|$)/i.test(target)) return null;
    try {
      return new URL(target).href;
    } catch {
      return null;
    }
  }
  try {
    const url = new URL(target);
    if (config.action === 'shortcuts') {
      return url.protocol === 'shortcuts:' && url.hostname === 'run-shortcut' && !!url.searchParams.get('name') &&
        [...url.searchParams.keys()].every(key => key === 'name') ? url.href : null;
    }
    if (!/^[a-z][a-z\d+.-]*:\/\//i.test(target) ||
        /^(?:http|https|file|data|blob|javascript|vbscript|about|chrome[\w-]*|edge[\w-]*|devtools|view-source|filesystem|shortcuts):$/i.test(url.protocol)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function urlMatches(url: string, pattern: string) {
  const regex = pattern.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp('^' + regex + '$').test(url);
}

export async function afterCopy(config: AfterCopy, source: chrome.tabs.Tab) {
  const target = actionTarget(config);
  if (!target) return;
  if (config.action === 'tab') {
    const tabs = (await chrome.tabs.query({})).filter(tab => tab.url && urlMatches(tab.url, target));
    tabs.sort((a, b) => Number(b.active) - Number(a.active) || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
    const tab = tabs[0];
    if (tab?.id !== undefined) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    }
  } else if (source.id !== undefined) {
    await chrome.tabs.update(source.id, { url: target });
  }
}
