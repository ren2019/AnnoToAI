import { t } from './shared/i18n';
import { afterCopy } from './shared/after-copy';
import { commentHistoryClearedKey, commentHistoryKey, isReusableComment, recentComments, type CommentHistory } from './shared/comment-history';
import { deleteDraftAnnotations, isDraftWrite, saveDraft, type DraftDeletion } from './shared/drafts';
import { readSettings } from './shared/settings';
import type { Reply } from './shared/messages';
import { exportNoticeKey, isDraftSelection, isExportNotice } from './shared/export-session';
import { defaultTool, isTool, type Tool } from './shared/tools';
import { exportSelected } from './export-selected';
import { clearToolbarCount, setToolbarCount, watchBrowserTheme } from './toolbar';

const actions = new Map<number, Promise<void>>();

function supported(url: string | undefined) {
  return !!url && /^https?:\/\//.test(url) && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)(?:[/?#]|$)/.test(url);
}

watchBrowserTheme(supported);

function sessionKey(id: number) {
  return 'active:' + id;
}

function inTab(id: number, task: () => Promise<void>) {
  const next = (actions.get(id) ?? Promise.resolve()).then(task).catch(() => undefined);
  actions.set(id, next);
  void next.then(() => { if (actions.get(id) === next) actions.delete(id); });
  return next;
}

async function switchOverlay(id: number, type: 'toggle' | 'activate', tool: Tool) {
  try {
    return await chrome.tabs.sendMessage(id, { type, tool }, { frameId: 0 }) === true;
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
    return await chrome.tabs.sendMessage(id, { type: 'activate', tool }, { frameId: 0 }) === true;
  }
}

async function resumeOverlay(id: number) {
  const key = 'tool:' + id;
  const saved: unknown = (await chrome.storage.session.get(key))[key];
  return switchOverlay(id, 'activate', isTool(saved) ? saved : defaultTool);
}

function toggle(tab: chrome.tabs.Tab) {
  const id = tab.id;
  if (id === undefined || !supported(tab.url)) return;
  inTab(id, async () => {
    const { settings } = await chrome.storage.local.get('settings');
    const tool = readSettings(settings).defaultTool;
    const key = 'tool:' + id;
    if (await switchOverlay(id, 'toggle', tool)) {
      await chrome.storage.session.set({ [sessionKey(id)]: true, [key]: tool });
    } else await chrome.storage.session.remove([sessionKey(id), key]);
  });
}

chrome.action.onClicked.addListener(toggle);
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'toggle' && tab) toggle(tab);
});
chrome.tabs.onUpdated.addListener((id, info, tab) => {
  if (info.status === 'loading') void clearToolbarCount(id).catch(() => undefined);
  if (info.status !== 'complete' || !supported(tab.url)) return;
  inTab(id, async () => {
    const key = sessionKey(id);
    if ((await chrome.storage.session.get(key))[key]) await resumeOverlay(id);
  });
});
chrome.tabs.onRemoved.addListener(id => {
  void clearToolbarCount(id).catch(() => undefined);
  inTab(id, () => chrome.storage.session.remove([sessionKey(id), 'tool:' + id, 'selection:' + id, exportNoticeKey(id)]));
});

async function openPage(url: string, source: chrome.tabs.Tab) {
  const matches = (await chrome.tabs.query({})).filter(tab => tab.url === url && !tab.pendingUrl);
  const target = matches.find(tab => tab.windowId === source.windowId) ?? matches[0]
    ?? await chrome.tabs.create({ url, windowId: source.windowId, active: true });
  if (target.id === undefined) throw new Error(t('exportRenderer'));
  const id = target.id;
  await chrome.storage.session.set({ [sessionKey(id)]: true });
  await chrome.tabs.update(id, { active: true });
  await chrome.windows.update(target.windowId, { focused: true });
  if ((await chrome.tabs.get(id)).status === 'complete') await resumeOverlay(id);
}

async function recoverExportNotice(tabId: number, documentId: string | undefined) {
  const key = exportNoticeKey(tabId);
  const notice = (await chrome.storage.session.get(key))[key];
  if (!isExportNotice(notice) || (documentId && notice.initiatorDocumentId === documentId)) return;
  await chrome.storage.session.remove(key);
  return notice.failure;
}

let historyOperation: Promise<unknown> = Promise.resolve();

function inCommentHistory<T>(task: () => Promise<T>) {
  const next = historyOperation.catch(() => undefined).then(task);
  historyOperation = next;
  return next;
}

async function readCommentHistory(): Promise<CommentHistory> {
  const state = await chrome.storage.local.get([commentHistoryKey, commentHistoryClearedKey]);
  const stored: unknown = state[commentHistoryKey];
  return {
    entries: Array.isArray(stored) ? recentComments(stored) : [],
    cleared: state[commentHistoryClearedKey] === true,
  };
}

function respondTo<T>(task: Promise<T>, respond: (reply: Reply<T>) => void) {
  void task.then(
    value => respond({ ok: true, value }),
    error => respond({ ok: false, error: error instanceof Error ? error.message : String(error) }),
  );
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

function isDraftDeletion(value: unknown): value is DraftDeletion {
  return !!value && typeof value === 'object' && 'url' in value && typeof value.url === 'string' &&
    supported(value.url) && 'ids' in value && strings(value.ids);
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.frameId !== 0 || !supported(sender.url)) return;
  if (message?.type === 'badge' && sender.tab?.id !== undefined &&
      typeof message.count === 'number' && Number.isInteger(message.count) && message.count >= 0) {
    const tabId = sender.tab.id;
    const active = message.active === true;
    const key = sessionKey(tabId);
    respondTo(Promise.all([
      setToolbarCount(tabId, active ? message.count : null),
      inTab(tabId, () => active ? chrome.storage.session.set({ [key]: true }) : chrome.storage.session.remove([key, 'tool:' + tabId])),
      chrome.tabs.getZoom(tabId),
    ]).then(results => results[2]), respond);
  }
  else if (message?.type === 'choose-tool' && sender.tab?.id !== undefined && isTool(message.tool)) {
    const key = 'tool:' + sender.tab.id;
    const tool = message.tool;
    inTab(sender.tab.id, () => chrome.storage.session.set({ [key]: tool }));
    return;
  }
  else if (message?.type === 'selection' && sender.tab?.id !== undefined) {
    const key = 'selection:' + sender.tab.id;
    const urls: unknown = message.urls;
    if (urls === undefined) respondTo(chrome.storage.session.get(key).then(result => result[key]), respond);
    else if (Array.isArray(urls) && urls.every(url => typeof url === 'string' && supported(url))) {
      respondTo(chrome.storage.session.set({ [key]: urls }), respond);
    } else return;
  }
  else if (message?.type === 'save-draft') {
    const { draft, previous, removed, added, changed } = message;
    if (!isDraftWrite(draft) || !supported(draft.url) || (previous !== undefined && typeof previous !== 'string') ||
        !strings(removed) || !strings(added) || !strings(changed)) return;
    respondTo(saveDraft(draft, previous, removed, added, changed), respond);
  }
  else if (message?.type === 'delete-draft-annotations') {
    const pages: unknown = message.pages;
    if (!Array.isArray(pages) || !pages.every(isDraftDeletion)) return;
    respondTo(deleteDraftAnnotations(pages), respond);
  }
  else if (message?.type === 'comment-history') {
    const value: unknown = message.comment;
    if (value === undefined) respondTo(inCommentHistory(readCommentHistory), respond);
    else if (isReusableComment(value)) respondTo(inCommentHistory(async () => {
      const { entries } = await readCommentHistory();
      await chrome.storage.local.set({ [commentHistoryKey]: recentComments([value, ...entries]) });
    }), respond);
    else return;
  }
  else if (message?.type === 'clear-comment-history') {
    respondTo(inCommentHistory(() => chrome.storage.local.set({
      [commentHistoryKey]: [],
      [commentHistoryClearedKey]: true,
    })), respond);
  }
  else if (message?.type === 'after-copy' && sender.tab) {
    const tab = sender.tab;
    respondTo(chrome.storage.local.get('settings').then(({ settings }) => afterCopy(readSettings(settings).afterCopy, tab)).catch(() => undefined), respond);
  }
  else if (message?.type === 'open-draft-page' && sender.tab && typeof message.url === 'string' && supported(message.url)) {
    respondTo(openPage(message.url, sender.tab), respond);
  }
  else if (message?.type === 'recover-export-notice' && sender.tab?.id !== undefined) {
    respondTo(recoverExportNotice(sender.tab.id, sender.documentId), respond);
  }
  else if (message?.type === 'export-selected' && (message.format === 'files' || message.format === 'zip')) {
    const pages: unknown = message.pages;
    if (!isDraftSelection(pages) || !pages.every(page => supported(page.url))) return;
    respondTo(exportSelected(sender, pages, message.format), respond);
  }
  else return;
  return true;
});
