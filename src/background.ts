import { t } from './shared/i18n';
import { afterCopy } from './shared/after-copy';
import { readSettings } from './shared/settings';
import { retryCapture } from './shared/capture';
import type { Capture, Reply } from './shared/messages';
import { allDrafts, readDraft } from './shared/drafts';
import { deleteShot, putShot, readShots, selectShots, type Shot } from './shared/shots';
import { downloadFiles, isSaveRequest, multiFiles } from './shared/download';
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
}

async function switchOverlay(id: number, type: 'toggle' | 'activate') {
  try {
    return await chrome.tabs.sendMessage(id, { type }, { frameId: 0 }) === true;
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
    return true;
  }
}

function toggle(tab: chrome.tabs.Tab) {
  const id = tab.id;
  if (id === undefined || !supported(tab.url)) return;
  inTab(id, async () => {
    const active = await switchOverlay(id, 'toggle');
    if (active) await chrome.storage.session.set({ [sessionKey(id)]: true });
    else await chrome.storage.session.remove(sessionKey(id));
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
    if ((await chrome.storage.session.get(key))[key]) await switchOverlay(id, 'activate');
  });
});
chrome.tabs.onRemoved.addListener(id => {
  void clearToolbarCount(id).catch(() => undefined);
  inTab(id, () => chrome.storage.session.remove(sessionKey(id)));
});

async function capture(sender: chrome.runtime.MessageSender): Promise<Capture> {
  const { id, windowId } = sender.tab ?? {};
  if (id === undefined || windowId === undefined || sender.frameId !== 0) throw new Error(t('captureSource'));
  let changed = false;
  const onActive = (info: chrome.tabs.OnActivatedInfo) => {
    if (info.windowId === windowId && info.tabId !== id) changed = true;
  };
  const onUpdated = (tabId: number, info: chrome.tabs.OnUpdatedInfo) => {
    if (tabId === id && (info.status === 'loading' || info.url)) changed = true;
  };
  async function verifyActive() {
    const [active] = await chrome.tabs.query({ active: true, windowId });
    if (changed || active?.id !== id || (active.url && active.url !== sender.url)) {
      throw new Error(t('inactiveTabCapture'));
    }
  }
  chrome.tabs.onActivated.addListener(onActive);
  chrome.tabs.onUpdated.addListener(onUpdated);
  try {
    return await retryCapture(async () => {
      await verifyActive();
      const zoom = await chrome.tabs.getZoom(id);
      const png = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
      await verifyActive();
      return { png, zoom };
    });
  } finally {
    chrome.tabs.onActivated.removeListener(onActive);
    chrome.tabs.onUpdated.removeListener(onUpdated);
  }
}

async function recordShot(shot: Shot, url: string) {
  if (shot.url !== url || shot.data?.page?.url !== url || typeof shot.revision !== 'string' ||
      typeof shot.png !== 'string' || !shot.png.startsWith('data:image/png;base64,')) {
    throw new Error(t('shotSourceMismatch'));
  }
  const draft = await readDraft(url);
  if (draft?.revision !== shot.revision) throw new Error(t('retryDraftShot'));
  await putShot(shot);
}

async function saveAll(format: 'files' | 'zip') {
  const drafts = await allDrafts();
  if (!drafts.length) throw new Error(t('noDrafts'));
  const screenshots = await readShots(drafts.map(draft => draft.url));
  const selection = selectShots(drafts, screenshots);
  if (selection.type === 'missing') return selection;
  const latest = await allDrafts();
  if (latest.length !== drafts.length || latest.some((draft, index) => draft.revision !== drafts[index].revision)) {
    const changed = selectShots(latest, screenshots);
    if (changed.type === 'missing') return changed;
    throw new Error(t('draftsChanged'));
  }
  const path = await downloadFiles({ type: 'save', format, files: multiFiles(selection.shots) });
  return { type: 'saved', path };
}

function respondTo<T>(task: Promise<T>, respond: (reply: Reply<T>) => void) {
  void task.then(
    value => respond({ ok: true, value }),
    error => respond({ ok: false, error: error instanceof Error ? error.message : String(error) }),
  );
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.frameId !== 0 || !supported(sender.url)) return;
  if (message?.type === 'capture') respondTo(capture(sender), respond);
  else if (message?.type === 'badge' && sender.tab?.id !== undefined &&
      typeof message.count === 'number' && Number.isInteger(message.count) && message.count >= 0) {
    const tabId = sender.tab.id;
    const active = message.active === true;
    const key = sessionKey(tabId);
    respondTo(Promise.all([
      setToolbarCount(tabId, active ? message.count : null),
      active ? chrome.storage.session.set({ [key]: true }) : chrome.storage.session.remove(key),
      chrome.tabs.getZoom(tabId),
    ]).then(results => results[2]), respond);
  }
  else if (message?.type === 'after-copy' && sender.tab) {
    const tab = sender.tab;
    respondTo(chrome.storage.local.get('settings').then(({ settings }) => afterCopy(readSettings(settings).afterCopy, tab)).catch(() => undefined), respond);
  }
  else if (message?.type === 'record-shot' && message.shot && sender.url) {
    respondTo(recordShot(message.shot, sender.url), respond);
  } else if (message?.type === 'shot-state' && sender.url) {
    const url = sender.url;
    respondTo(readShots([url]).then(([shot]) => shot?.revision ?? null), respond);
  } else if (message?.type === 'clear-shot' && sender.url) {
    const url = sender.url;
    respondTo(readDraft(url).then(draft => { if (!draft) return deleteShot(url); }), respond);
  } else if (message?.type === 'save-all' && (message.format === 'files' || message.format === 'zip')) {
    respondTo(saveAll(message.format), respond);
  }
  else if (isSaveRequest(message)) respondTo(downloadFiles(message), respond);
  else return;
  return true;
});
