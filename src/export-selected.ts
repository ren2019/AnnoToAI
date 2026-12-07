import { retryCapture } from './shared/capture';
import { allDrafts, type Draft } from './shared/drafts';
import { downloadFiles, exportFiles, type SaveRequest } from './shared/download';
import { exportNoticeKey, type DraftRef, type ExportFailure, type ExportNotice, type ExportResult, type FinishCapture, type PrepareCapture, type VerifyCapture, type CapturedPage } from './shared/export-session';
import { t } from './shared/i18n';
import type { Reply } from './shared/messages';

type LiveTab = { id: number; windowId: number; url: string };
type PageTarget = { draft: Draft; tab: LiveTab };

function hasLiveUrl(tab: chrome.tabs.Tab | undefined, url: string): tab is chrome.tabs.Tab & LiveTab {
  return tab?.id !== undefined && tab.url === url && !tab.pendingUrl;
}

async function renderer<T>(tabId: number, message: PrepareCapture | VerifyCapture | FinishCapture) {
  const reply: Reply<T> | undefined = await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
  if (reply?.ok) return reply.value;
  throw new Error(reply?.error ?? t('exportRenderer'));
}

let exporting = false;

export async function exportSelected(source: chrome.runtime.MessageSender, selection: DraftRef[], format: SaveRequest['format']): Promise<ExportResult> {
  if (!source.url || !hasLiveUrl(source.tab, source.url)) throw new Error(t('captureSource'));
  const sourceTab = source.tab;
  if (exporting) throw new Error(t('exportBusy'));
  exporting = true;

  const sourcePage = { url: source.url, title: sourceTab.title || source.url };
  let page: Pick<Draft, 'url' | 'title'> = sourcePage;
  const touched = new Map<number, Draft>();
  const expectedActive = new Map([[sourceTab.windowId, sourceTab.id]]);
  let expectedWindow = sourceTab.windowId;
  let userSwitched = false;
  let invalidated: Pick<Draft, 'url' | 'title'> | undefined;
  let restoreNeeded = false;
  let initiatorNavigated = false;

  function onActivated(info: chrome.tabs.OnActivatedInfo) {
    if (info.tabId !== expectedActive.get(info.windowId)) userSwitched = true;
  }
  function onFocusChanged(windowId: number) {
    if (windowId !== chrome.windows.WINDOW_ID_NONE && windowId !== expectedWindow) userSwitched = true;
  }
  function onUpdated(id: number, info: chrome.tabs.OnUpdatedInfo) {
    if (info.status === 'loading' || info.url) onRemoved(id);
  }
  function onRemoved(id: number) {
    if (id === sourceTab.id) initiatorNavigated = true;
    invalidated ??= touched.get(id) ?? (id === sourceTab.id ? sourcePage : undefined);
  }
  function checkChanges() {
    if (invalidated) {
      page = invalidated;
      throw new Error(t('exportTabChanged'));
    }
    if (userSwitched) throw new Error(t('inactiveTabCapture'));
  }
  async function checkActive(tab: LiveTab) {
    const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    checkChanges();
    if (!hasLiveUrl(active, tab.url) || active.id !== tab.id) throw new Error(t('exportTabChanged'));
  }
  async function checkRevisions() {
    const latest = new Map((await allDrafts()).map(draft => [draft.url, draft]));
    checkChanges();
    for (const selected of selection) {
      if (latest.get(selected.url)?.revision !== selected.revision) {
        page = { url: selected.url, title: titles.get(selected.url) || selected.url };
        throw new Error(t('exportDraftChanged'));
      }
    }
  }
  function progress(count: number) {
    void chrome.tabs.sendMessage(sourceTab.id, { type: 'export-progress', count, total: selection.length }, {
      frameId: 0, ...(source.documentId ? { documentId: source.documentId } : {}),
    }).catch(() => undefined);
  }

  const titles = new Map<string, string>();
  chrome.tabs.onActivated.addListener(onActivated);
  chrome.tabs.onUpdated.addListener(onUpdated);
  chrome.tabs.onRemoved.addListener(onRemoved);
  chrome.tabs.onDetached.addListener(onRemoved);
  chrome.windows.onFocusChanged.addListener(onFocusChanged);
  try {
    try {
      await chrome.storage.session.remove(exportNoticeKey(sourceTab.id));
      await checkActive(sourceTab);
      const [drafts, tabs] = await Promise.all([allDrafts(), chrome.tabs.query({})]);
      const byUrl = new Map(drafts.map(draft => [draft.url, draft]));
      const targets: PageTarget[] = [];
      for (const selected of selection) {
        const draft = byUrl.get(selected.url);
        page = draft ?? { url: selected.url, title: selected.url };
        if (!draft || draft.revision !== selected.revision) throw new Error(t('exportDraftChanged'));
        titles.set(draft.url, draft.title);
        const matches = tabs.filter(tab => hasLiveUrl(tab, draft.url)).filter(tab => !tab.discarded);
        const preferred = matches.find(tab => tab.id === sourceTab.id);
        if (!preferred && !matches.length) throw new Error(t('exportPageClosed'));
        if (!preferred && matches.length > 1) throw new Error(t('exportPageAmbiguous'));
        const tab = preferred ?? matches[0];
        touched.set(tab.id, draft);
        targets.push({ draft, tab });
      }
      checkChanges();

      const captured: CapturedPage[] = [];
      for (const { draft, tab } of targets) {
        page = draft;
        progress(captured.length + 1);
        await checkRevisions();
        const current = await chrome.tabs.get(tab.id);
        checkChanges();
        if (!hasLiveUrl(current, draft.url)) throw new Error(t('exportTabChanged'));
        if (tab.windowId !== expectedWindow) {
          restoreNeeded = true;
          expectedWindow = tab.windowId;
          expectedActive.set(tab.windowId, tab.id);
          await chrome.windows.update(tab.windowId, { focused: true });
          checkChanges();
        }
        if (!current.active) {
          restoreNeeded = true;
          expectedActive.set(tab.windowId, tab.id);
          await chrome.tabs.update(tab.id, { active: true });
        }
        await checkActive(tab);
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
        await checkActive(tab);
        const id = crypto.randomUUID();
        try {
          const zoom = await chrome.tabs.getZoom(tab.id);
          await renderer<void>(tab.id, { type: 'prepare-export-capture', id, draft, zoom });
          const png = await retryCapture(async () => {
            await checkActive(tab);
            const png = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
            await checkActive(tab);
            return png;
          });
          const endZoom = await chrome.tabs.getZoom(tab.id);
          captured.push(await renderer<CapturedPage>(tab.id, { type: 'verify-export-capture', id, png, zoom: endZoom }));
          await checkActive(tab);
        } finally {
          await renderer(tab.id, { type: 'finish-export-capture', id }).catch(() => undefined);
        }
      }
      await checkRevisions();
      const files = exportFiles(captured);
      const path = await downloadFiles({ type: 'save', format, files }, checkRevisions);
      return { type: 'saved', path };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const failure: ExportFailure = { type: 'page-failed', url: page.url, title: page.title, reason };
      if (initiatorNavigated) {
        const initiator = await chrome.tabs.get(sourceTab.id).catch(() => undefined);
        if (initiator) {
          const [frame] = await chrome.scripting.executeScript({
            target: { tabId: sourceTab.id }, func: () => undefined,
          }).catch(() => []);
          if (initiator.pendingUrl || !source.documentId || frame?.documentId !== source.documentId) {
            const notice: ExportNotice = { initiatorDocumentId: source.documentId, failure };
            await chrome.storage.session.set({ [exportNoticeKey(sourceTab.id)]: notice });
            void chrome.tabs.sendMessage(sourceTab.id, { type: 'export-notice-available' }, { frameId: 0 }).catch(() => undefined);
          }
        }
      }
      return failure;
    } finally {
      if (restoreNeeded && !userSwitched) {
        const initiator = await chrome.tabs.get(sourceTab.id).catch(() => undefined);
        if (initiator?.windowId === sourceTab.windowId && !userSwitched) {
          expectedActive.set(sourceTab.windowId, sourceTab.id);
          expectedWindow = sourceTab.windowId;
          await chrome.tabs.update(sourceTab.id, { active: true }).catch(() => undefined);
          if (!userSwitched) await chrome.windows.update(sourceTab.windowId, { focused: true }).catch(() => undefined);
        }
      }
    }
  } finally {
    chrome.tabs.onActivated.removeListener(onActivated);
    chrome.tabs.onUpdated.removeListener(onUpdated);
    chrome.tabs.onRemoved.removeListener(onRemoved);
    chrome.tabs.onDetached.removeListener(onRemoved);
    chrome.windows.onFocusChanged.removeListener(onFocusChanged);
    exporting = false;
  }
}
