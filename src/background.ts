import { retryCapture } from './shared/capture';
import type { Capture, Reply } from './shared/messages';
import { downloadFiles, isSaveRequest } from './shared/download';

const actions = new Map<number, Promise<void>>();

function supported(url: string | undefined) {
  return !!url && /^https?:\/\//.test(url) && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)(?:[/?#]|$)/.test(url);
}

async function toggle(tab: chrome.tabs.Tab) {
  const id = tab.id;
  if (id === undefined || !supported(tab.url)) return;
  const next = (actions.get(id) ?? Promise.resolve()).then(async () => {
    try {
      await chrome.tabs.sendMessage(id, { type: 'toggle' }, { frameId: 0 });
    } catch {
      await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
    }
  }).catch(() => {
    // Navigation and restricted documents can reject injection.
  });
  actions.set(id, next);
  await next;
  if (actions.get(id) === next) actions.delete(id);
}

chrome.action.onClicked.addListener(tab => void toggle(tab));
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'toggle' && tab) void toggle(tab);
});


async function capture(sender: chrome.runtime.MessageSender): Promise<Capture> {
  const { id, windowId } = sender.tab ?? {};
  if (id === undefined || windowId === undefined || sender.frameId !== 0) throw new Error('无法识别截图来源');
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
      throw new Error('截图已取消：请在原页面保持标签页激活后重试');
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

function respondTo<T>(task: Promise<T>, respond: (reply: Reply<T>) => void) {
  void task.then(
    value => respond({ ok: true, value }),
    error => respond({ ok: false, error: error instanceof Error ? error.message : String(error) }),
  );
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.frameId !== 0 || !supported(sender.url)) return;
  if (message?.type === 'capture') respondTo(capture(sender), respond);
  else if (message?.type === 'badge' && sender.tab?.id !== undefined && typeof message.count === 'number') {
    const tabId = sender.tab.id;
    const text = message.active ? String(message.count) : '';
    respondTo(Promise.all([
      chrome.action.setBadgeText({ tabId, text }),
      chrome.action.setBadgeBackgroundColor({ tabId, color: '#a51f32' }),
    ]), respond);
  }
  else if (isSaveRequest(message)) respondTo(downloadFiles(message), respond);
  else return;
  return true;
});
