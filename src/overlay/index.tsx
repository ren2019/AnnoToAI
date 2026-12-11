import { t } from '../shared/i18n';
import magpie from '@magpie-ui/react/styles.css?inline';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { defaultTool, isTool, type Tool } from '../shared/tools';
import { boundsOf, commentBounds, makeCanvas, hit } from './canvas';
import layout from './overlay.css?inline';
import { waitForPaint } from './wait-for-paint';
import { isComment, moved, newId, numbered, type Anchor, type Annotation, type Comment, type Pair, type Point, type Rect } from '../shared/annotations';
import { recentComments, type CommentHistory } from '../shared/comment-history';
import { measure } from '../shared/relation';
import { History } from '../shared/history';
import { defaults, readSettings, type Settings } from '../shared/settings';
import { allDrafts, type Draft, type DraftDeletion } from '../shared/drafts';
import { environment } from '../shared/env';
import { draftsMarkdown, pageExport } from '../shared/export';
import { checkPixelBytes, fitPng } from '../shared/capture';
import { copyWhenReady, writeText } from '../shared/clipboard';
import { send, type Reply } from '../shared/messages';
import type { CapturedPage, ExportFailure, ExportResult, PrepareCapture, VerifyCapture } from '../shared/export-session';
import { anchor, documentRect, elementAt, pickRect, resolveAnnotations } from '../shared/selector';

let close: (() => void) | undefined;
let activeOverlay: { surface: ReturnType<typeof makeCanvas>; content: HTMLElement; paint: () => void; recoverExportNotice: () => void } | undefined;
let requestCapture: { id: string; release: () => void; verify: (message: VerifyCapture) => Promise<CapturedPage> } | undefined;
let exportProgress: ((count: number, total: number) => void) | undefined;
const initialized = Symbol.for('annotoai.content.initialized');

function isNoteTool(tool: Tool) {
  return tool === 'callout' || tool === 'text';
}

function appendOverlay() {
  const host = document.createElement('div');
  host.id = 'annotoai';
  host.style.cssText = 'all:initial!important;position:absolute!important;top:0!important;left:0!important;z-index:2147483647!important;pointer-events:none!important';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = new CSSStyleSheet();
  style.replaceSync(magpie + layout);
  shadow.adoptedStyleSheets = [style];
  document.documentElement.append(host);
  return { host, shadow };
}

async function prepareCapture({ id, draft, zoom }: PrepareCapture) {
  const controller = new AbortController();
  const { settings } = await chrome.storage.local.get('settings');
  await waitForPaint(controller.signal);
  if (requestCapture || draft.url !== location.href) throw new Error(t('exportRenderer'));
  checkPixelBytes(innerWidth * devicePixelRatio, innerHeight * devicePixelRatio);
  const overlay = activeOverlay;
  let temporary: HTMLElement | undefined;
  const signature = () => [scrollX, scrollY, innerWidth, innerHeight, devicePixelRatio].join(':');
  const page = { title: draft.title, url: draft.url, capturedAt: new Date().toISOString() };
  let timeout: number | undefined;
  function release() {
    if (requestCapture?.id === id) requestCapture = undefined;
    controller.abort();
    clearTimeout(timeout);
    temporary?.remove();
    overlay?.content.style.removeProperty('visibility');
    overlay?.paint();
  }
  try {
    let surface = overlay?.surface;
    if (!surface) {
      const { host, shadow } = appendOverlay();
      temporary = host;
      surface = makeCanvas(shadow);
    }
    overlay?.content.style.setProperty('visibility', 'hidden');
    surface.canvas.classList.add('capture-ink');
    controller.signal.addEventListener('abort', () => surface.canvas.classList.remove('capture-ink'), { once: true });
    surface.resize();
    const annotations = resolveAnnotations(draft.items, page.capturedAt);
    surface.paint(annotations, readSettings(settings).annotationColor);
    const viewport = signature();
    const env = environment(surface.mode, zoom);
    function verifyViewport() {
      if (controller.signal.aborted || document.hidden || location.href !== draft.url || signature() !== viewport) {
        throw new Error(t('viewportChanged'));
      }
    }
    function abortIfViewportChanged() {
      if (signature() !== viewport) controller.abort();
    }
    window.addEventListener('resize', abortIfViewportChanged, { signal: controller.signal });
    window.addEventListener('scroll', abortIfViewportChanged, { passive: true, signal: controller.signal });
    const onVisibility = () => { if (document.hidden) release(); };
    document.addEventListener('visibilitychange', onVisibility, { signal: controller.signal });
    requestCapture = { id, release, async verify(message) {
      verifyViewport();
      if (message.zoom !== zoom) throw new Error(t('viewportChanged'));
      const png = await fitPng(message.png);
      verifyViewport();
      return { data: pageExport(page, env, annotations), png };
    } };
    timeout = window.setTimeout(release, 10_000);
    await waitForPaint(controller.signal);
    verifyViewport();
  } catch (error) {
    release();
    throw error;
  }
}

function open(initialTool: Tool = defaultTool) {
  if (close) return;
  requestCapture?.release();
  const { host, shadow } = appendOverlay();
  const content = document.createElement('div');
  const theme = matchMedia('(prefers-color-scheme: dark)');
  content.dataset.theme = theme.matches ? 'dark' : 'light';
  content.className = 'ui';
  content.lang = t('languageTag');
  content.dataset.font = 'system';
  const surface = makeCanvas(shadow);
  shadow.append(content);
  const root = createRoot(content);
  const listeners = new AbortController();
  const { signal } = listeners;
  let items: Annotation[] = [];
  let route = location.href;
  let currentDraft: Draft | undefined;
  let drafts: Draft[] = [];
  let selection: Set<string> | undefined;
  const restoreSelection = send<string[] | undefined>({ type: 'selection' }).then(urls => {
    if (urls) selection ??= new Set(urls);
  }, () => undefined);
  let sidebarOpen = false;
  let reveal: { id: string } | undefined;
  let lastCanvasClick: string | undefined;
  let deliveryStatus = '';
  let copyPath: string | undefined;
  let loading = true;
  let restoreRequest = 0;
  let writes: Promise<unknown> = Promise.resolve();
  let zoom = 1;
  let tool = initialTool;
  let selected: string | undefined;
  let editing: Comment | null = null;
  let first: { element: Element; anchor: Anchor } | null = null;
  let pairPreview: Pair | undefined;
  let drag: Annotation | undefined;
  let moving: { item: Annotation; from: Point; dragged: boolean } | undefined;
  let history = new History();
  let hover: Rect | undefined;
  let hovered: Element | null = null;
  let pendingHover: Point | undefined;
  let needsPaint = false;
  let frame = 0;
  let busy = false;
  let status = '';
  let settings = defaults;
  let pendingSettings = 0;
  let settingsOpen = false;

  function refresh() {
    const selectedUrls = selection ?? defaultSelection();
    root.render(<App tool={tool} choose={choose} editing={editing} commentAnchor={commentAnchor} loadCommentHistory={loadCommentHistory} previewNote={previewNote} finishNote={finishNote} exit={exit}
      busy={busy || loading} status={status} settings={settings} updateSettings={updateSettings}
      tooltipContainer={content}
      settingsOpen={settingsOpen} toggleSettings={toggleSettings} items={items} canUndo={history.canUndo} canRedo={history.canRedo}
      undo={() => replay('undo')} redo={() => replay('redo')}
      sidebar={{
        open: sidebarOpen, editing: editing !== null, toggle: toggleSidebar, drafts, route, title: document.title || location.hostname, selected: selectedUrls, setSelected, setAllSelected,
        activeId: selected, reveal, locate: focusItem, edit: editItem, remove, clear: clearPages, openPage, copy, save,
        status: deliveryStatus, copyPath: copyPath ? copySavedPath : undefined,
      }} />);
  }

  function toggleSidebar() {
    lastCanvasClick = undefined;
    sidebarOpen = settingsOpen || !sidebarOpen;
    settingsOpen = false;
    refresh();
  }

  function defaultSelection() {
    return new Set(currentDraft ? [route] : []);
  }

  function setSelected(url: string, checked: boolean) {
    selection ??= defaultSelection();
    if (checked) selection.add(url);
    else selection.delete(url);
    saveSelection();
  }

  function setAllSelected(checked: boolean) {
    selection = new Set(checked ? drafts.map(page => page.url) : []);
    saveSelection();
  }

  function saveSelection() {
    void send({ type: 'selection', urls: [...(selection ?? [])] }).catch(error => {
      deliveryStatus = errorText(error);
      if (!signal.aborted) refresh();
    });
    refresh();
  }

  function openSelection() {
    return drafts.filter(draft => selection ? selection.has(draft.url) : draft.url === route);
  }

  function paint(hoverOnly = false) {
    if (!hoverOnly) needsPaint = true;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const repaint = needsPaint;
      needsPaint = false;
      if (requestCapture) return;
      if (pendingHover) {
        const point = pendingHover;
        pendingHover = undefined;
        const overAnnotation = isNoteTool(tool) && hit(surface.ctx, items, { x: point.x + scrollX, y: point.y + scrollY });
        const candidate = overAnnotation ? null : elementAt(surface.canvas, point);
        if (candidate !== hovered) {
          hovered = candidate;
          const rect = pickRect(candidate);
          hover = rect && (tool !== 'pair' || !first) ? documentRect(rect) : undefined;
          pairPreview = first && candidate && candidate !== first.element && rect
            ? makePair(first.anchor, anchor(candidate, rect), 'preview')
            : undefined;
        } else if (!repaint) return;
      }
      surface.paint(items, settings.annotationColor, drag ?? editing ?? undefined, hover, selected, first ? { first: first.anchor.rect, preview: pairPreview } : undefined);
    });
  }

  function errorText(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }

  async function copy() {
    const pages = openSelection();
    if (busy || editing || loading || !pages.length) return;
    deliveryStatus = '';
    copyPath = undefined;
    busy = true;
    try {
      await writeText(draftsMarkdown(pages), content);
      deliveryStatus = t('copiedText');
      if (settings.afterCopy.action !== 'none' && !signal.aborted) void send({ type: 'after-copy' }).catch(() => undefined);
    } catch (error) {
      deliveryStatus = errorText(error);
    } finally {
      busy = false;
      if (!signal.aborted) refresh();
    }
  }

  async function copySavedPath() {
    if (!copyPath) return;
    try {
      await writeText(copyPath, content);
      copyPath = undefined;
      deliveryStatus = t('copiedPath');
    } catch (error) {
      deliveryStatus = errorText(error);
    }
    if (!signal.aborted) refresh();
  }

  function formatExportFailure(result: ExportFailure) {
    return t('exportPageFailed', result.title, result.url, result.reason);
  }

  function recoverExportNotice() {
    void send<ExportFailure | undefined>({ type: 'recover-export-notice' }).then(failure => {
      if (!failure || signal.aborted || busy) return;
      deliveryStatus = formatExportFailure(failure);
      sidebarOpen = true;
      refresh();
    }).catch(() => undefined);
  }

  function save() {
    const pages = openSelection().map(({ url, revision }) => ({ url, revision }));
    if (busy || editing || loading || !pages.length) return;
    const { format, copyPath: shouldCopyPath } = settings;
    busy = true;
    deliveryStatus = t('exportProgress', 1, pages.length);
    copyPath = undefined;
    exportProgress = (count, total) => {
      deliveryStatus = t('exportProgress', count, total);
      if (!signal.aborted) refresh();
    };
    const path = writes.then(() => send<ExportResult>({ type: 'export-selected', pages, format })).then(result => {
      if (result.type === 'saved') return result.path;
      throw new Error(formatExportFailure(result));
    });
    const copied = shouldCopyPath ? copyWhenReady(path) : Promise.resolve();
    void Promise.allSettled([path, copied]).then(([result, clipboard]) => {
      if (result.status === 'rejected') {
        deliveryStatus = errorText(result.reason);
        return;
      }
      deliveryStatus = format === 'zip' ? t('savedZip') : t('savedLoose');
      if (shouldCopyPath) {
        if (clipboard.status === 'fulfilled') deliveryStatus = t('savedCopiedPath', deliveryStatus);
        else {
          deliveryStatus = t('savedRetryPath', deliveryStatus);
          copyPath = result.value;
        }
      }
    }).finally(() => {
      busy = false;
      exportProgress = undefined;
      if (!signal.aborted) refresh();
    });
    refresh();
  }

  function updateSettings(change: Partial<Settings>) {
    settings = { ...settings, ...change };
    refresh();
    if (change.annotationColor) paint();
    try {
      const write = chrome.storage.local.set({ settings });
      pendingSettings++;
      void write.catch(error => {
        status = errorText(error);
        if (!signal.aborted) refresh();
      }).finally(() => { pendingSettings--; });
    } catch (error) {
      status = errorText(error);
      refresh();
    }
  }

  function toggleSettings() {
    settingsOpen = !settingsOpen;
    editing = null;
    refresh();
    paint();
  }

  function resetInteraction() {
    lastCanvasClick = undefined;
    settingsOpen = false;
    selected = undefined;
    editing = null;
    first = null;
    drag = moving = undefined;
    clearHover();
  }

  function applyTool(next: Tool) {
    tool = next;
    surface.canvas.classList.toggle('click-through', next === 'click');
  }

  function choose(next: Tool) {
    resetInteraction();
    applyTool(next);
    void chrome.runtime.sendMessage({ type: 'choose-tool', tool }).catch(() => undefined);
    refresh();
    paint();
  }

  function commentAnchor() {
    if (!editing) return;
    const ink = items.some(item => item.id === editing?.id) ? items : [...items, editing];
    const number = numbered(ink).find(item => item.id === editing?.id)?.n ?? undefined;
    return commentBounds(surface.ctx, editing, number);
  }

  async function loadCommentHistory() {
    const history = await send<CommentHistory>({ type: 'comment-history' }).catch(() => null);
    if (!history) return [];
    if (history.cleared) return history.entries;
    const saved = [...drafts].reverse().flatMap(draft => draft.items.flatMap(item => isComment(item) ? [item.note] : []));
    return recentComments([...history.entries, ...saved]);
  }

  function previewNote(value: string) {
    if (!editing) return;
    editing = { ...editing, note: value };
    paint();
  }

  function finishNote(value: string | null) {
    if (editing && value !== null && !loading && !busy && !requestCapture && (editing.type !== 'text' || value.trim())) {
      const note = { ...editing, note: value.trim() ? value : '' };
      const existing = items.find(item => item.id === note.id);
      if (!existing || (isComment(existing) && existing.note !== note.note)) {
        commit(existing ? items.map(item => item.id === note.id ? note : item) : [...items, note]);
        if (note.note) void send({ type: 'comment-history', comment: note.note }).catch(() => undefined);
      }
    }
    editing = null;
    refresh();
    paint();
  }

  function exit(endSession = true) {
    lastCanvasClick = undefined;
    requestCapture?.release();
    activeOverlay = undefined;
    listeners.abort();
    cancelAnimationFrame(frame);
    root.unmount();
    host.remove();
    close = undefined;
    if (endSession) badge(false);
  }

  function badge(active = true) {
    void send<number>({ type: 'badge', active, count: items.length }).then(value => { zoom = value; }, () => {
      if (!signal.aborted && !chrome.runtime?.id) {
        status = t('extensionUpdated');
        refresh();
      }
    });
  }

  function replace(next: Annotation[]) {
    const editingId = editing?.id;
    if (editingId && items.some(item => item.id === editingId) && !next.some(item => item.id === editingId)) editing = null;
    const prior = new Map(items.map(item => [item.id, item]));
    const nextIds = new Set(next.map(item => item.id));
    const previous = currentDraft?.revision;
    const removed = items.filter(item => !nextIds.has(item.id)).map(item => item.id);
    const added = next.filter(item => !prior.has(item.id)).map(item => item.id);
    const changed = next.filter(item => prior.has(item.id) && prior.get(item.id) !== item).map(item => item.id);
    items = next;
    const draft = {
      url: route, title: document.title || location.hostname, revision: newId(),
      updatedAt: new Date().toISOString(), env: environment(surface.mode, zoom), items,
    };
    currentDraft = items.length ? draft : undefined;
    drafts = drafts.filter(page => page.url !== route);
    if (currentDraft) drafts.push(currentDraft);
    drafts.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.url.localeCompare(b.url));
    const write = writes.catch(() => undefined).then(() => send<boolean>({ type: 'save-draft', draft, previous, removed, added, changed }));
    writes = write;
    void write.then(reconciled => {
      if (reconciled && route === draft.url && !signal.aborted) void restore(route);
    }, error => {
      status = t('draftFailed', errorText(error));
      if (!signal.aborted) refresh();
    });
    if (!items.some(item => item.id === selected)) selected = undefined;
    badge();
    refresh();
    paint();
  }

  function commit(next: Annotation[]) {
    if (loading || busy || requestCapture) return;
    history.push(items);
    replace(next);
  }

  function replay(direction: 'undo' | 'redo') {
    if (loading || busy || requestCapture) return;
    const next = history[direction](items);
    if (next) replace(next);
  }

  function remove(id: string) {
    commit(items.filter(item => item.id !== id));
  }

  async function clearPages(pages: DraftDeletion[], singlePage: boolean) {
    if (busy || loading || requestCapture) return;
    const page = pages[0];
    if (singlePage && page?.url === route) {
      const ids = new Set(page.ids);
      commit(items.filter(item => !ids.has(item.id)));
      return;
    }
    busy = true;
    deliveryStatus = '';
    refresh();
    try {
      await writes.catch(() => undefined);
      await send({ type: 'delete-draft-annotations', pages });
      await restore(route);
    } catch (error) {
      deliveryStatus = errorText(error);
    } finally {
      busy = false;
      if (!signal.aborted) refresh();
    }
  }

  async function openPage(url: string) {
    try {
      await send({ type: 'open-draft-page', url });
    } catch (error) {
      deliveryStatus = errorText(error);
      if (!signal.aborted) refresh();
    }
  }

  function editItem(item: Comment) {
    if (busy || loading) return;
    focusItem(item);
    editing = item;
    refresh();
    paint();
  }

  function focusItem(item: Annotation) {
    const rect = boundsOf(item);
    resetInteraction();
    selected = item.id;
    scrollTo({ left: Math.max(0, rect.x + rect.w / 2 - innerWidth / 2), top: Math.max(0, rect.y + rect.h / 2 - innerHeight / 2) });
    refresh();
    paint();
  }

  const documentPoint = (event: PointerEvent): Point => ({ x: event.clientX + scrollX, y: event.clientY + scrollY });
  const clientPoint = (event: PointerEvent): Point => ({ x: event.clientX, y: event.clientY });
  const canvas = surface.canvas;
  window.addEventListener('pointerdown', event => {
    if (tool === 'click' && settingsOpen && !event.composedPath().includes(host)) toggleSettings();
  }, { signal, capture: true });
  canvas.addEventListener('pointerdown', event => {
    lastCanvasClick = undefined;
    if (tool === 'click' || !event.isPrimary || event.button !== 0 || editing || busy || loading || requestCapture) return;
    if (!chrome.runtime?.id) {
      status = t('extensionUpdated');
      refresh();
      return;
    }
    if (settingsOpen) {
      toggleSettings();
      return;
    }
    event.preventDefault();
    const point = documentPoint(event);
    if (tool === 'rect' || tool === 'arrow') {
      drag = { id: newId(), type: tool, from: point, to: point };
      canvas.setPointerCapture(event.pointerId);
    } else if (tool === 'pair') {
      clearHover();
      const element = elementAt(canvas, clientPoint(event));
      const rect = pickRect(element);
      if (!element || !rect) {
        first = null;
        pairPreview = undefined;
      } else if (!first) {
        first = { element, anchor: anchor(element, rect) };
      } else if (element !== first.element) {
        editing = makePair(first.anchor, anchor(element, rect), newId());
        first = null;
        pairPreview = undefined;
        refresh();
      }
    } else {
      clearHover();
      const item = event.altKey ? undefined : hit(surface.ctx, items, point);
      selected = item?.id;
      if (item) {
        moving = { item, from: point, dragged: false };
        canvas.setPointerCapture(event.pointerId);
        refresh();
      } else {
        const element = event.altKey ? null : elementAt(canvas, clientPoint(event));
        const rect = pickRect(element);
        const target = element && rect ? anchor(element, rect) : null;
        editing = { id: newId(), type: tool, at: point, target, note: '', ...(target ? { offset: { x: 0, y: 0 } } : {}) };
        refresh();
      }
    }
    paint();
  }, { signal });
  canvas.addEventListener('pointermove', event => {
    if (moving) {
      if (!event.isPrimary) return;
      const point = documentPoint(event);
      const delta = { x: point.x - moving.from.x, y: point.y - moving.from.y };
      moving.dragged ||= Math.hypot(delta.x, delta.y) >= 3;
      if (moving.dragged) drag = moved(moving.item, delta);
    } else if (drag?.type === 'rect' || drag?.type === 'arrow') drag = { ...drag, to: documentPoint(event) };
    else if (!editing && (tool === 'pair' || (isNoteTool(tool) && !event.altKey))) {
      pendingHover = clientPoint(event);
      paint(true);
      return;
    } else if (pendingHover || hover) clearHover();
    else return;
    paint();
  }, { signal });
  function clearHover() {
    hovered = null;
    hover = pendingHover = pairPreview = undefined;
  }
  canvas.addEventListener('pointerleave', () => {
    clearHover();
    paint();
  }, { signal });
  canvas.addEventListener('pointerup', event => {
    if (!event.isPrimary) return;
    const to = documentPoint(event);
    if (moving) {
      const { item, from, dragged } = moving;
      if (Math.hypot(to.x - from.x, to.y - from.y) >= 3) {
        commit(items.map(candidate => candidate.id === item.id ? moved(item, { x: to.x - from.x, y: to.y - from.y }) : candidate));
      } else if (!dragged) {
        if (!sidebarOpen && isComment(item)) lastCanvasClick = item.id;
        sidebarOpen = true;
        reveal = { id: item.id };
        refresh();
      }
    } else if ((drag?.type === 'rect' || drag?.type === 'arrow') && Math.hypot(to.x - drag.from.x, to.y - drag.from.y) >= 3) {
      commit([...items, { ...drag, to }]);
    }
    drag = moving = undefined;
    paint();
  }, { signal });
  canvas.addEventListener('pointercancel', () => { drag = moving = undefined; paint(); }, { signal });
  function editClickedComment(event: MouseEvent, expected?: string) {
    if (!isNoteTool(tool) || event.altKey || editing || busy || loading || requestCapture) return false;
    const item = hit(surface.ctx, items, { x: event.clientX + scrollX, y: event.clientY + scrollY });
    if (!item || !isComment(item) || (expected !== undefined && item.id !== expected)) return false;
    editing = item;
    clearHover();
    refresh();
    paint();
    return true;
  }

  canvas.addEventListener('dblclick', event => { editClickedComment(event); }, { signal });
  window.addEventListener('click', event => {
    const path = event.composedPath();
    if (path.includes(canvas) || !lastCanvasClick) return;
    const expected = lastCanvasClick;
    lastCanvasClick = undefined;
    const sidebar = content.querySelector('.annotation-sidebar');
    if (event.detail === 2 && sidebar && path.includes(sidebar) && editClickedComment(event, expected)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, { signal, capture: true });
  window.addEventListener('keydown', event => {
    if (event.key === 'Alt' && isNoteTool(tool) && (hover || pendingHover)) {
      clearHover();
      paint();
    }
    if (event.key === 'Escape') {
      if (settingsOpen && content.querySelector('.settings-select-list:popover-open')) return;
      event.preventDefault();
      lastCanvasClick = undefined;
      const popup = content.querySelector<HTMLDialogElement>('.sidebar-popover[open]');
      if (popup && !editing && !settingsOpen) {
        popup.dispatchEvent(new Event('cancel', { cancelable: true }));
        return;
      }
      if (editing) finishNote(null);
      else if (settingsOpen) {
        toggleSettings();
        shadow.querySelector<HTMLButtonElement>('.toolbar[data-expanded="false"] .toolbar-toggle, .toolbar[data-expanded="true"] .settings-toggle')?.focus({ preventScroll: true });
      }
      else if (sidebarOpen) {
        toggleSidebar();
        shadow.querySelector<HTMLButtonElement>('.annotation-count')?.focus({ preventScroll: true });
      }
      else if (first) {
        first = null;
        clearHover();
        paint();
      }
      else if (selected) { selected = undefined; refresh(); paint(); }
      else if (tool !== 'click' && tool !== defaultTool) choose(defaultTool);
      else exit();
    } else if (tool !== 'click' && !editing && !busy && !loading && !(event.composedPath()[0] instanceof HTMLInputElement)) {
      if ((event.key === 'Delete' || event.key === 'Backspace') && selected) {
        event.preventDefault();
        remove(selected);
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        replay(event.shiftKey ? 'redo' : 'undo');
      }
    }
  }, { signal, capture: true });
  function makePair(a: Anchor, b: Anchor, id: string): Pair {
    return { id, type: 'pair', a, b, relation: measure(a.rect, b.rect, new Date().toISOString(), a.bbox || b.bbox), note: '' };
  }
  async function restore(url: string) {
    const request = ++restoreRequest;
    const previous = currentDraft?.revision;
    try {
      await Promise.all([writes, restoreSelection]);
      const saved = await allDrafts();
      if (signal.aborted || request !== restoreRequest || route !== url || location.href !== url || currentDraft?.revision !== previous) return;
      const draft = saved.find(candidate => candidate.url === url);
      drafts = saved;
      currentDraft = draft;
      if (draft?.revision !== previous || loading) {
        items = draft?.items ?? [];
        history = new History();
        resetInteraction();
        paint();
        badge();
      }
    } catch (error) {
      if (!signal.aborted) status = errorText(error);
    } finally {
      if (!signal.aborted && request === restoreRequest && route === url) {
        loading = false;
        refresh();
      }
    }
  }

  function syncRoute() {
    if (location.href === route) return;
    route = location.href;
    loading = true;
    items = [];
    currentDraft = undefined;
    status = '';
    deliveryStatus = '';
    copyPath = undefined;
    resetInteraction();
    refresh();
    paint();
    void restore(route);
  }

  if ('navigation' in window && window.navigation instanceof EventTarget) {
    window.navigation.addEventListener('currententrychange', syncRoute, { signal });
  }
  window.addEventListener('popstate', syncRoute, { signal });
  window.addEventListener('hashchange', syncRoute, { signal });
  window.addEventListener('focus', () => { if (!editing && !busy) void restore(route); }, { signal });
  window.addEventListener('pageshow', () => { syncRoute(); void restore(route); }, { signal });
  window.addEventListener('pagehide', () => exit(false), { signal });

  window.addEventListener('resize', () => { if (!requestCapture) surface.resize(); clearHover(); paint(); }, { signal });
  window.addEventListener('scroll', () => {
    const repaint = hover || pairPreview || editing || surface.mode === 'viewport' || isNoteTool(tool);
    clearHover();
    if (repaint) paint();
  }, { signal, passive: true });
  theme.addEventListener('change', () => { content.dataset.theme = theme.matches ? 'dark' : 'light'; }, { signal });
  const observer = new ResizeObserver(() => { if (!requestCapture) surface.resize(); paint(); });
  observer.observe(document.documentElement);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  close = exit;
  activeOverlay = { surface, content, paint: () => { surface.resize(); paint(); }, recoverExportNotice };
  applyTool(tool);
  recoverExportNotice();
  badge();
  void restore(route);
  const settingsListener: Parameters<typeof chrome.storage.local.onChanged.addListener>[0] = changes => {
    if (changes.settings && pendingSettings === 0) {
      settings = readSettings(changes.settings.newValue);
      refresh();
      paint();
    }
    if (Object.keys(changes).some(key => key.startsWith('draft:'))) void restore(route);
  };
  chrome.storage.local.onChanged.addListener(settingsListener);
  signal.addEventListener('abort', () => chrome.storage.local.onChanged.removeListener(settingsListener), { once: true });
  void chrome.storage.local.get('settings').then(({ settings: value }) => {
    settings = readSettings(value);
    if (!signal.aborted) { refresh(); paint(); }
  }, () => undefined);
  refresh();
  paint();
}

function respondTo<T>(task: Promise<T>, respond: (reply: Reply<T>) => void) {
  void task.then(
    value => respond({ ok: true, value }),
    error => respond({ ok: false, error: error instanceof Error ? error.message : String(error) }),
  );
}

if (!Reflect.get(globalThis, initialized)) {
  Reflect.set(globalThis, initialized, true);
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type === 'toggle' || message?.type === 'activate') {
      if (message.type === 'toggle' && close) close();
      else open(isTool(message.tool) ? message.tool : undefined);
      respond(!!close);
    } else if (message?.type === 'prepare-export-capture') {
      respondTo(prepareCapture(message), respond);
      return true;
    } else if (message?.type === 'verify-export-capture') {
      if (requestCapture && requestCapture.id === message.id) respondTo(requestCapture.verify(message), respond);
      else respond({ ok: false, error: t('viewportChanged') });
      return true;
    } else if (message?.type === 'finish-export-capture') {
      if (requestCapture && requestCapture.id === message.id) requestCapture.release();
      respond({ ok: true });
    } else if (message?.type === 'export-notice-available') {
      activeOverlay?.recoverExportNotice();
    } else if (message?.type === 'export-progress') {
      exportProgress?.(message.count, message.total);
    }
  });
}
