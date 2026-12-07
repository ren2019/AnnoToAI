import { t } from '../shared/i18n';
import magpie from '@magpie-ui/react/styles.css?inline';
import { createRoot } from 'react-dom/client';
import { App, type Panel, type Tool } from './App';
import { boundsOf, makeCanvas, hit } from './canvas';
import layout from './overlay.css?inline';
import { waitForPaint } from './wait-for-paint';
import { isComment, moved, newId, type Anchor, type Annotation, type Comment, type Pair, type Point, type Rect } from '../shared/annotations';
import { measure } from '../shared/relation';
import { History } from '../shared/history';
import { bundleFiles } from '../shared/download';
import type { MissingShot } from '../shared/shots';
import { defaults, readSettings, type Settings } from '../shared/settings';
import { allDrafts, readDraft, writeDraft } from '../shared/drafts';
import { environment } from '../shared/env';
import { markdown, pageExport, pagesMarkdown } from '../shared/export';
import { checkPixelBytes, fitPng } from '../shared/capture';
import { copyBundle, copyWhenReady, writeText, type ExportBundle } from '../shared/clipboard';
import { send, type Capture } from '../shared/messages';
import { anchor, documentRect, elementAt, pickRect, resolveAnnotations } from '../shared/selector';

let close: (() => void) | undefined;
const initialized = Symbol.for('annotoai.content.initialized');
const defaultTool = 'callout';

function isNoteTool(tool: Tool) {
  return tool === 'callout' || tool === 'text';
}

function open() {
  if (close) return;
  const host = document.createElement('div');
  host.id = 'annotoai';
  host.style.cssText = 'all:initial!important;position:absolute!important;top:0!important;left:0!important;z-index:2147483647!important;pointer-events:none!important';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = new CSSStyleSheet();
  style.replaceSync(magpie + layout);
  shadow.adoptedStyleSheets = [style];
  const content = document.createElement('div');
  const theme = matchMedia('(prefers-color-scheme: dark)');
  content.dataset.theme = theme.matches ? 'dark' : 'light';
  content.className = 'ui';
  content.lang = t('languageTag');
  content.dataset.font = 'system';
  document.documentElement.append(host);
  const surface = makeCanvas(shadow);
  shadow.append(content);
  const root = createRoot(content);
  const listeners = new AbortController();
  const { signal } = listeners;
  let items: Annotation[] = [];
  let route = location.href;
  let revision: string | undefined;
  let shotRevision: string | null = null;
  let missing: MissingShot[] = [];
  let loading = true;
  let restoreRequest = 0;
  let writes: Promise<unknown> = Promise.resolve();
  let zoom = 1;
  let tool: Tool = defaultTool;
  let selected: string | undefined;
  let editing: Comment | null = null;
  let first: { element: Element; anchor: Anchor } | null = null;
  let pairPreview: Pair | undefined;
  let drag: Annotation | undefined;
  let moving: { item: Annotation; from: Point } | undefined;
  let history = new History();
  let hover: Rect | undefined;
  let hovered: Element | null = null;
  let pendingHover: Point | undefined;
  let needsPaint = false;
  let frame = 0;
  let busy = false;
  let status = '';
  let fallback: { kind: 'copyText' | 'copyPath'; text: string } | null = null;
  let capturing = false;
  let settings = defaults;
  let pendingSettings = 0;
  let panel: Panel | null = null;

  function refresh() {
    root.render(<App tool={tool} choose={choose} editing={editing} previewNote={previewNote} finishNote={finishNote} exit={exit}
      copy={() => copy(false)} copyAll={() => copy(true)} copyFallback={fallback ? { label: t(fallback.kind), run: copyFallback } : null} busy={busy || loading} status={status} save={save} settings={settings} updateSettings={updateSettings}
      saveAll={saveAll} captureShot={captureShot} missing={missing}
      tooltipContainer={content}
      shotState={shotRevision && shotRevision === revision ? t('shotCurrent') : shotRevision ? t('shotOutdated') : t('shotPending')}
      panel={panel} togglePanel={togglePanel} items={items} canUndo={history.canUndo} canRedo={history.canRedo}
      undo={() => replay('undo')} redo={() => replay('redo')} locate={focusItem} remove={remove} clear={() => commit([])} />);
  }

  function paint(hoverOnly = false) {
    if (!hoverOnly) needsPaint = true;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const repaint = needsPaint;
      needsPaint = false;
      if (capturing) return;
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
      surface.paint(items, drag ?? editing ?? undefined, hover, selected, first ? { first: first.anchor.rect, preview: pairPreview } : undefined);
    });
  }

  async function collect(): Promise<ExportBundle> {
    checkPixelBytes(innerWidth * devicePixelRatio, innerHeight * devicePixelRatio);
    const page = { title: document.title || location.hostname, url: location.href, capturedAt: new Date().toISOString() };
    const annotations = resolveAnnotations(items, page.capturedAt);
    const mode = surface.mode;
    capturing = true;
    content.style.visibility = 'hidden';
    surface.paint(annotations);
    const viewport = viewportSignature();
    try {
      await waitForPaint(signal);
      const { png, zoom } = await send<Capture>({ type: 'capture' });
      if (signal.aborted || page.url !== location.href || viewportSignature() !== viewport) {
        throw new Error(t('viewportChanged'));
      }
      const data = pageExport(page, environment(mode, zoom), annotations);
      return { data, png: await fitPng(png), text: markdown(data) };
    } finally {
      capturing = false;
      content.style.removeProperty('visibility');
      paint();
    }
  }

  function viewportSignature() {
    return [scrollX, scrollY, innerWidth, innerHeight, devicePixelRatio].join(':');
  }

  async function collectAll() {
    const [current, drafts] = await Promise.all([collect(), writes.then(allDrafts)]);
    const pages = drafts.map(draft => draft.url === current.data.page.url
      ? current.data
      : pageExport({ url: draft.url, title: draft.title, capturedAt: draft.updatedAt }, draft.env, draft.items));
    if (!pages.length) pages.push(current.data);
    return { ...current, text: pagesMarkdown(pages, current.data.page.url) };
  }

  function copy(all: boolean) {
    if (busy || editing || loading) return;
    busy = true;
    status = '';
    fallback = null;
    missing = [];
    const bundle = all ? collectAll() : collect();
    const write = copyBundle(bundle);
    refresh();
    void Promise.allSettled([bundle, write]).then(async ([capture, clipboard]) => {
      if (capture.status === 'rejected') {
        status = errorText(capture.reason);
      } else if (clipboard.status === 'fulfilled') {
        status = t('copiedBundle');
        runAfterCopy();
      } else if (!signal.aborted) {
        fallback = { kind: 'copyText', text: capture.value.text };
        try {
          await send<string>({ type: 'save', format: 'files', files: [{ name: 'shot.png', url: capture.value.png }] });
          status = t('copyImageDownloaded');
        } catch (error) {
          status = t('copyImageFailed', errorText(error));
        }
      }
    }).finally(() => {
      busy = false;
      if (!signal.aborted) refresh();
    });
  }

  function errorText(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }

  function runAfterCopy() {
    if (settings.afterCopy.action !== 'none' && !signal.aborted) void send({ type: 'after-copy' }).catch(() => undefined);
  }

  async function copyFallback() {
    const pending = fallback;
    if (!pending) return;
    try {
      await writeText(pending.text, content);
      fallback = null;
      status = pending.kind === 'copyPath' ? t('copiedPath') : t('copiedText');
      if (pending.kind === 'copyText') runAfterCopy();
    } catch (error) {
      status = errorText(error);
    }
    if (!signal.aborted) refresh();
  }

  function save() {
    if (busy || editing || loading) return;
    const format = settings.format;
    saveSelection(collect().then(bundle => send<string>({ type: 'save', format, files: bundleFiles(bundle) })));
  }

  function saveAll() {
    if (busy || editing || loading) return;
    const { format } = settings;
    const path = writes.then(() => send<{ type: 'saved'; path: string } | { type: 'missing'; pages: MissingShot[] }>({ type: 'save-all', format }))
      .then(result => {
        if (result.type === 'saved') return result.path;
        missing = result.pages;
        panel = null;
        throw new Error(t('needShots', missing.length));
      });
    saveSelection(path);
  }

  function captureShot() {
    if (busy || editing || loading || !revision) return;
    const currentRevision = revision;
    busy = true;
    status = '';
    fallback = null;
    missing = [];
    void Promise.all([collect(), writes]).then(([{ png, data }]) => {
      if (revision !== currentRevision) throw new Error(t('retryDraftShot'));
      return send({ type: 'record-shot', shot: { url: data.page.url, revision: currentRevision, png, data } });
    }).then(() => {
      if (revision === currentRevision) {
        shotRevision = currentRevision;
        status = t('capturedPage');
      }
    }, error => { status = errorText(error); }).finally(() => {
      busy = false;
      if (!signal.aborted) refresh();
    });
    refresh();
  }

  function saveSelection(path: Promise<string>) {
    busy = true;
    status = '';
    fallback = null;
    missing = [];
    const { format, copyPath } = settings;
    const copied = copyPath ? copyWhenReady(path) : Promise.resolve();
    void Promise.allSettled([path, copied]).then(([result, clipboard]) => {
      if (result.status === 'rejected') {
        status = errorText(result.reason);
        return;
      }
      status = format === 'zip' ? t('savedZip') : t('savedLoose');
      if (copyPath) {
        if (clipboard.status === 'fulfilled') status = t('savedCopiedPath', status);
        else {
          status = t('savedRetryPath', status);
          fallback = { kind: 'copyPath', text: result.value };
        }
      }
    }).finally(() => {
      busy = false;
      if (!signal.aborted) refresh();
    });
    refresh();
  }

  function updateSettings(change: Partial<Settings>) {
    settings = { ...settings, ...change };
    refresh();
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

  function togglePanel(name: typeof panel) {
    panel = panel === name ? null : name;
    missing = [];
    editing = null;
    refresh();
    paint();
  }

  function choose(next: Tool) {
    panel = null;
    missing = [];
    tool = next;
    selected = undefined;
    editing = null;
    first = null;
    drag = moving = undefined;
    clearHover();
    surface.canvas.classList.toggle('click-through', next === 'click');
    surface.canvas.style.cursor = next === 'click' ? 'default' : 'crosshair';
    refresh();
    paint();
  }

  function previewNote(value: string) {
    if (!editing) return;
    editing = { ...editing, note: value };
    paint();
  }

  function finishNote(value: string | null) {
    if (editing && value !== null && (editing.type !== 'text' || value.trim())) {
      const note = { ...editing, note: value.trim() };
      const existing = items.find(item => item.id === note.id);
      if (!existing) commit([...items, note]);
      else if ('note' in existing && existing.note !== note.note) commit(items.map(item => item.id === note.id ? note : item));
    }
    editing = null;
    refresh();
    paint();
  }

  function exit() {
    listeners.abort();
    cancelAnimationFrame(frame);
    root.unmount();
    host.remove();
    close = undefined;
    badge(false);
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
    items = next;
    const draft = {
      url: route, title: document.title || location.hostname, revision: newId(),
      updatedAt: new Date().toISOString(), env: environment(surface.mode, zoom), items,
    };
    revision = items.length ? draft.revision : undefined;
    writes = writes.catch(() => undefined).then(() => writeDraft(draft)).then(() => {
      if (!draft.items.length && route === draft.url && !revision) {
        shotRevision = null;
        return send({ type: 'clear-shot' });
      }
    });
    void writes.catch(error => {
      status = t('draftFailed', errorText(error));
      if (!signal.aborted) refresh();
    });
    if (!items.some(item => item.id === selected)) selected = undefined;
    badge();
    refresh();
    paint();
  }

  function commit(next: Annotation[]) {
    if (loading || busy) return;
    history.push(items);
    replace(next);
  }

  function replay(direction: 'undo' | 'redo') {
    const next = history[direction](items);
    if (next) replace(next);
  }

  function remove(id: string) {
    commit(items.filter(item => item.id !== id));
  }

  function focusItem(item: Annotation) {
    const rect = boundsOf(item);
    choose(isNoteTool(tool) ? tool : defaultTool);
    selected = item.id;
    scrollTo({ left: Math.max(0, rect.x + rect.w / 2 - innerWidth / 2), top: Math.max(0, rect.y + rect.h / 2 - innerHeight / 2) });
    paint();
  }

  const documentPoint = (event: PointerEvent): Point => ({ x: event.clientX + scrollX, y: event.clientY + scrollY });
  const clientPoint = (event: PointerEvent): Point => ({ x: event.clientX, y: event.clientY });
  const canvas = surface.canvas;
  window.addEventListener('pointerdown', event => {
    if (tool === 'click' && (panel || missing.length) && !event.composedPath().includes(host)) togglePanel(null);
  }, { signal, capture: true });
  canvas.addEventListener('pointerdown', event => {
    if (tool === 'click' || event.button !== 0 || editing || busy || loading) return;
    if (!chrome.runtime?.id) {
      status = t('extensionUpdated');
      refresh();
      return;
    }
    if (panel || missing.length) {
      panel = null;
      missing = [];
      refresh();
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
        moving = { item, from: point };
        canvas.setPointerCapture(event.pointerId);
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
      const point = documentPoint(event);
      drag = moved(moving.item, { x: point.x - moving.from.x, y: point.y - moving.from.y });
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
    const to = documentPoint(event);
    if (moving) {
      const { item, from } = moving;
      if (Math.hypot(to.x - from.x, to.y - from.y) >= 3) {
        commit(items.map(candidate => candidate.id === item.id ? moved(item, { x: to.x - from.x, y: to.y - from.y }) : candidate));
      }
    } else if ((drag?.type === 'rect' || drag?.type === 'arrow') && Math.hypot(to.x - drag.from.x, to.y - drag.from.y) >= 3) {
      commit([...items, { ...drag, to }]);
    }
    drag = moving = undefined;
    paint();
  }, { signal });
  canvas.addEventListener('pointercancel', () => { drag = moving = undefined; paint(); }, { signal });
  canvas.addEventListener('dblclick', event => {
    if (!isNoteTool(tool) || event.altKey || editing || busy || loading) return;
    const item = hit(surface.ctx, items, { x: event.clientX + scrollX, y: event.clientY + scrollY });
    if (item && isComment(item)) {
      editing = item;
      clearHover();
      refresh();
      paint();
    }
  }, { signal });
  window.addEventListener('keydown', event => {
    if (event.key === 'Alt' && isNoteTool(tool) && (hover || pendingHover)) {
      clearHover();
      paint();
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (editing) finishNote(null);
      else if (panel || missing.length) {
        if (panel === 'about' && shadow.activeElement?.closest('#annotoai-about')) {
          shadow.querySelector<HTMLButtonElement>('.about-toggle')?.focus({ preventScroll: true });
        }
        togglePanel(null);
      }
      else if (first) {
        first = null;
        clearHover();
        paint();
      }
      else if (selected) { selected = undefined; paint(); }
      else if (tool !== defaultTool) choose(defaultTool);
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
    const previous = revision;
    try {
      await writes;
      const draft = await readDraft(url);
      const captured = draft ? await send<string | null>({ type: 'shot-state' }) : null;
      if (signal.aborted || request !== restoreRequest || route !== url || location.href !== url || revision !== previous) return;
      shotRevision = captured;
      if (draft?.revision !== revision || loading) {
        items = draft?.items ?? [];
        revision = draft?.revision;
        history = new History();
        choose(defaultTool);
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
    revision = undefined;
    shotRevision = null;
    drag = moving = undefined;
    status = '';
    fallback = null;
    missing = [];
    choose(defaultTool);
    void restore(route);
  }

  if ('navigation' in window && window.navigation instanceof EventTarget) {
    window.navigation.addEventListener('currententrychange', syncRoute, { signal });
  }
  window.addEventListener('popstate', syncRoute, { signal });
  window.addEventListener('hashchange', syncRoute, { signal });
  window.addEventListener('focus', () => { if (!editing && !busy) void restore(route); }, { signal });
  window.addEventListener('pageshow', () => { syncRoute(); void restore(route); }, { signal });

  window.addEventListener('resize', () => { surface.resize(); clearHover(); paint(); }, { signal });
  window.addEventListener('scroll', () => {
    const repaint = hover || pairPreview || surface.mode === 'viewport' || isNoteTool(tool);
    clearHover();
    if (repaint) paint();
  }, { signal, passive: true });
  theme.addEventListener('change', () => { content.dataset.theme = theme.matches ? 'dark' : 'light'; }, { signal });
  const observer = new ResizeObserver(() => { surface.resize(); paint(); });
  observer.observe(document.documentElement);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  close = exit;
  badge();
  void restore(route);
  const settingsListener: Parameters<typeof chrome.storage.local.onChanged.addListener>[0] = changes => {
    if (changes.settings && pendingSettings === 0) {
      settings = readSettings(changes.settings.newValue);
      refresh();
    }
  };
  chrome.storage.local.onChanged.addListener(settingsListener);
  signal.addEventListener('abort', () => chrome.storage.local.onChanged.removeListener(settingsListener), { once: true });
  void chrome.storage.local.get('settings').then(({ settings: value }) => {
    settings = readSettings(value);
    if (!signal.aborted) refresh();
  }, () => undefined);
  refresh();
  paint();
}

if (!Reflect.get(globalThis, initialized)) {
  Reflect.set(globalThis, initialized, true);
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type === 'toggle') {
      if (close) close();
      else open();
      respond(!!close);
    } else if (message?.type === 'activate') {
      open();
      respond(!!close);
    }
  });
  open();
}
