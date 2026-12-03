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
