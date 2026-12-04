import { t } from './shared/i18n';

const themePage = 'toolbar-theme.html';
const themeUrl = chrome.runtime.getURL(themePage);
const countPrefix = 'toolbar-count:';
const darkKey = 'toolbar-dark';
const probeKey = 'toolbar-theme-probe';
let pending = Promise.resolve();

async function readProbe() {
  const { [probeKey]: probe } = await chrome.storage.session.get(probeKey);
  if (probe && typeof probe === 'object' &&
      'tabId' in probe && typeof probe.tabId === 'number' &&
      'documentId' in probe && typeof probe.documentId === 'string') {
    return { tabId: probe.tabId, documentId: probe.documentId };
  }
}

function enqueue(update: () => Promise<void>) {
  const next = pending.then(update);
  pending = next.catch(() => undefined);
  return next;
}

function icon(dark: boolean, count: number | null = null, tabId?: number) {
  const state = count === null ? 'idle' : count === 0 ? 'active' : count >= 10 ? '9plus' : String(count);
  const base = `icons/${dark ? 'dark' : 'light'}/${state}`;
  return chrome.action.setIcon({ tabId, path: { 16: `${base}-16.png`, 32: `${base}-32.png` } });
}

export function setToolbarCount(tabId: number, count: number | null) {
  return enqueue(async () => {
    const key = countPrefix + tabId;
    const state = await chrome.storage.session.get([darkKey, key]);
    if (state[key] === count) return;
    // An idle tab-specific icon still overrides the global icon when the theme changes.
    await Promise.all([
      icon(state[darkKey] === true, count, tabId),
      chrome.action.setTitle({ tabId, title: `AnnoToAI · ${t(count === null ? 'activate' : 'exit')}` }),
    ]);
    await chrome.storage.session.set({ [key]: count });
  });
}

export function clearToolbarCount(tabId: number) {
  return enqueue(() => chrome.storage.session.remove(countPrefix + tabId));
}

async function updateTheme(dark: boolean) {
  const state = await chrome.storage.session.get();
  if (state[darkKey] === dark) return;
  await icon(dark);
  await Promise.allSettled(Object.entries(state).flatMap(([key, count]) =>
    key.startsWith(countPrefix) && (typeof count === 'number' || count === null)
      ? [icon(dark, count, Number(key.slice(countPrefix.length)))]
      : []));
  await chrome.storage.session.set({ [darkKey]: dark });
}

chrome.runtime.onMessage.addListener((message: unknown, sender) => {
  if (message && typeof message === 'object' &&
      'type' in message && message.type === 'toolbar-theme' &&
      'dark' in message && typeof message.dark === 'boolean') {
    const dark = message.dark;
    void enqueue(async () => {
      const probe = await readProbe();
      if (probe ? sender.tab?.id === probe.tabId && sender.documentId === probe.documentId
        : sender.url === themeUrl) await updateTheme(dark);
    }).catch(() => undefined);
  }
});

async function openThemeMonitor() {
  if ((await chrome.runtime.getContexts({ documentUrls: [themeUrl] })).length) return;
  await chrome.offscreen.createDocument({
    url: themePage,
    reasons: [chrome.offscreen.Reason.MATCH_MEDIA],
    justification: 'Keep the annotation toolbar icon in sync with the browser color scheme.',
  });
}

function observeTheme() {
  const colorScheme = matchMedia('(prefers-color-scheme: dark)');
  const key = 'annotoaiStopThemeProbe';
  if (!Object.hasOwn(globalThis, key)) {
    const report = () => {
      void chrome.runtime.sendMessage({ type: 'toolbar-theme', dark: colorScheme.matches }).catch(() => undefined);
    };
    colorScheme.addEventListener('change', report);
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: () => {
        colorScheme.removeEventListener('change', report);
        Reflect.deleteProperty(globalThis, key);
      },
    });
  }
  return colorScheme.matches;
}

export function watchBrowserTheme(supported: (url: string | undefined) => boolean) {
  function selectProbe(preferred?: number, changed?: number) {
    void enqueue(async () => {
      const previous = await readProbe();
      if (preferred === undefined && changed !== undefined && previous && previous.tabId !== changed) return;
      const tabs = (await chrome.tabs.query({ windowType: 'normal' }))
        .filter(tab => !tab.incognito && supported(tab.url));
      const tabId = (tabs.find(tab => tab.id === preferred) ??
        tabs.find(tab => tab.id === previous?.tabId) ??
        tabs.find(tab => tab.active) ?? tabs[0])?.id;
      if (tabId === undefined && !previous) return;
      if (tabId === previous?.tabId && tabId !== changed && tabId !== preferred) return;

      // Chrome's offscreen document sees the device mode. A regular tab also reflects
      // the browser's explicit light/dark override, including while Settings is open.
      if (tabId !== undefined) {
        const [result] = await chrome.scripting.executeScript({
          target: { tabId }, func: observeTheme,
        }).catch(() => []);
        if (result?.documentId && typeof result.result === 'boolean') {
          await chrome.storage.session.set({ [probeKey]: { tabId, documentId: result.documentId } });
          await updateTheme(result.result);
          if (previous && previous.tabId !== tabId) {
            void chrome.scripting.executeScript({
              target: { tabId: previous.tabId, documentIds: [previous.documentId] },
              func: () => {
                const stop = Object.getOwnPropertyDescriptor(globalThis, 'annotoaiStopThemeProbe')?.value;
                if (typeof stop === 'function') stop();
              },
            }).catch(() => undefined);
          }
          return;
        }
        if (previous && previous.tabId !== changed && tabs.some(tab => tab.id === previous.tabId)) return;
      }
      await chrome.storage.session.remove(probeKey);
    }).catch(() => undefined);
  }

  function start() {
    void openThemeMonitor().catch(() => undefined);
    void chrome.tabs.query({ active: true, lastFocusedWindow: true })
      .then(([tab]) => selectProbe(tab?.id)).catch(() => undefined);
  }

  chrome.runtime.onInstalled.addListener(start);
  chrome.runtime.onStartup.addListener(start);
  chrome.tabs.onActivated.addListener(({ tabId }) => selectProbe(tabId));
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.status === 'complete') selectProbe(tab.active ? tabId : undefined, tabId);
  });
  chrome.tabs.onRemoved.addListener(tabId => selectProbe(undefined, tabId));
}
