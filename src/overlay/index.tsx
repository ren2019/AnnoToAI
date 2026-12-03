import magpie from '@magpie-ui/react/styles.css?inline';
import { createRoot } from 'react-dom/client';
import { App, type Tool } from './App';
import { boundsOf, makeCanvas, hit } from './canvas';
import layout from './overlay.css?inline';
import { isComment, moved, newId, type Anchor, type Annotation, type Comment, type Pair, type Point, type Rect } from '../shared/annotations';
import { measure } from '../shared/relation';
import { History } from '../shared/history';
import { bundleFiles } from '../shared/download';
import { defaults, readSettings, type Settings } from '../shared/settings';
import { environment } from '../shared/env';
import { markdown, pageExport } from '../shared/export';
import { checkPixelBytes, fitPng } from '../shared/capture';
import { copyBundle, writeText, type ExportBundle } from '../shared/clipboard';
import { send, type Capture } from '../shared/messages';
import { anchor, documentRect, elementAt, pickRect, resolveAnnotations } from '../shared/selector';

let close: (() => void) | undefined;
let items: Annotation[] = [];

function toggle() {
  if (close) return close();
  const host = document.createElement('div');
  host.id = 'annotoai';
  host.style.cssText = 'all:initial!important;position:absolute!important;top:0!important;left:0!important;z-index:2147483647!important;pointer-events:none!important';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = magpie + layout;
  const content = document.createElement('div');
  const theme = matchMedia('(prefers-color-scheme: dark)');
  content.dataset.theme = theme.matches ? 'dark' : 'light';
  content.className = 'ui';
  content.dataset.font = 'system';
  shadow.append(style);
  document.documentElement.append(host);
  const surface = makeCanvas(shadow);
  shadow.append(content);
  const root = createRoot(content);
  const listeners = new AbortController();
  const { signal } = listeners;
  let tool: Tool = 'select';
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
  let frame = 0;
  let busy = false;
  let status = '';
  let fallbackText = '';
  let capturing = false;
  let settings = defaults;
  let panel: 'settings' | 'list' | null = null;

  function refresh() {
    root.render(<App tool={tool} choose={choose} editing={editing} finishNote={finishNote} exit={exit}
      copy={copy} copyText={fallbackText ? copyText : null} busy={busy} status={status} save={save} settings={settings} setFormat={setFormat}
      panel={panel} togglePanel={togglePanel} items={items} canUndo={history.canUndo} canRedo={history.canRedo}
      undo={() => replay('undo')} redo={() => replay('redo')} locate={focusItem} remove={remove} clear={() => commit([])} />);
  }

  function paint() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (capturing) return;
      if (pendingHover) {
        const candidate = elementAt(surface.canvas, pendingHover);
        pendingHover = undefined;
        if (candidate === hovered && !drag) return;
        hovered = candidate;
        const rect = pickRect(candidate);
        hover = rect && tool === 'callout' ? documentRect(rect) : undefined;
        pairPreview = first && candidate && candidate !== first.element && rect
          ? makePair(first.anchor, anchor(candidate, rect), 'preview')
          : undefined;
      }
      surface.paint(items, drag, hover, selected, first ? { first: first.anchor.rect, preview: pairPreview } : undefined);
    });
  }

  async function collect(): Promise<ExportBundle> {
    checkPixelBytes(innerWidth * devicePixelRatio, innerHeight * devicePixelRatio);
    const page = { title: document.title || location.hostname, url: location.href, capturedAt: new Date().toISOString() };
    const annotations = resolveAnnotations(items, page.capturedAt);
    const mode = surface.mode;
    capturing = true;
    content.style.visibility = 'hidden';
    surface.canvas.style.pointerEvents = 'none';
    surface.paint(annotations);
    try {
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const { png, zoom } = await send<Capture>({ type: 'capture' });
      if (signal.aborted || page.url !== location.href) throw new Error('截图已取消：页面已改变');
      const data = pageExport(page, environment(mode, zoom), annotations);
      return { data, png: await fitPng(png), text: markdown(data) };
    } finally {
      capturing = false;
      surface.canvas.style.removeProperty('pointer-events');
      content.style.removeProperty('visibility');
      paint();
    }
  }

  function copy() {
    if (busy || editing) return;
    busy = true;
    status = fallbackText = '';
    const bundle = collect();
    const write = copyBundle(bundle);
    refresh();
    void Promise.allSettled([bundle, write]).then(async ([capture, clipboard]) => {
      if (capture.status === 'rejected') {
        status = errorText(capture.reason);
      } else if (clipboard.status === 'fulfilled') {
        status = '已复制图片和文字';
      } else if (!signal.aborted) {
        fallbackText = capture.value.text;
        try {
          await send<string>({ type: 'save', format: 'files', files: [{ name: 'shot.png', url: capture.value.png }] });
          status = '图文复制失败，截图已下载。点「复制文字」继续';
        } catch (error) {
          status = '图文复制失败，截图无法下载。' + errorText(error);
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

  async function copyText() {
    try {
      await writeText(fallbackText, content);
      fallbackText = '';
      status = '已复制文字';
    } catch (error) {
      status = errorText(error);
    }
    if (!signal.aborted) refresh();
  }

  function save() {
    if (busy || editing) return;
    busy = true;
    status = fallbackText = '';
    const format = settings.format;
    void collect().then(bundle => send<string>({ type: 'save', format, files: bundleFiles(bundle) })).then(() => {
      status = format === 'zip' ? '已另存 ZIP' : '已另存散文件';
    }, error => {
      status = errorText(error);
    }).finally(() => {
      busy = false;
      if (!signal.aborted) refresh();
    });
    refresh();
  }

  function setFormat(format: Settings['format']) {
    settings = { format };
    refresh();
    void chrome.storage.local.set({ settings }).catch(error => { status = String(error); refresh(); });
  }

  function togglePanel(name: typeof panel) {
    panel = panel === name ? null : name;
    editing = null;
    refresh();
  }

  function choose(next: Tool) {
    panel = null;
    tool = next;
    selected = undefined;
    editing = null;
    first = null;
    pairPreview = undefined;
    hover = undefined;
    hovered = null;
    pendingHover = undefined;
    surface.canvas.style.cursor = next === 'select' ? 'default' : 'crosshair';
    refresh();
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
    void send({ type: 'badge', active, count: items.length }).catch(() => {
      if (!signal.aborted && !chrome.runtime?.id) {
        status = '扩展已更新，请刷新此页后重新开启标注';
        refresh();
      }
    });
  }

  function replace(next: Annotation[]) {
    items = next;
    if (!items.some(item => item.id === selected)) selected = undefined;
    badge();
    refresh();
    paint();
  }

  function commit(next: Annotation[]) {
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
    choose('select');
    selected = item.id;
    scrollTo({ left: Math.max(0, rect.x + rect.w / 2 - innerWidth / 2), top: Math.max(0, rect.y + rect.h / 2 - innerHeight / 2) });
    paint();
  }

  const documentPoint = (event: PointerEvent): Point => ({ x: event.clientX + scrollX, y: event.clientY + scrollY });
  const clientPoint = (event: PointerEvent): Point => ({ x: event.clientX, y: event.clientY });
  const canvas = surface.canvas;
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || editing || busy) return;
    if (!chrome.runtime?.id) {
      status = '扩展已更新，请刷新此页后重新开启标注';
      refresh();
      return;
    }
    if (panel) {
      panel = null;
      refresh();
      return;
    }
    event.preventDefault();
    const point = documentPoint(event);
    if (tool === 'rect' || tool === 'arrow') {
      drag = { id: newId(), type: tool, from: point, to: point };
      canvas.setPointerCapture(event.pointerId);
    } else if (tool === 'select') {
      const item = hit(surface.ctx, items, point);
      selected = item?.id;
      if (item) {
        moving = { item, from: point };
        canvas.setPointerCapture(event.pointerId);
      }
    } else if (tool === 'pair') {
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
      const element = event.altKey ? null : elementAt(canvas, clientPoint(event));
      const rect = pickRect(element);
      editing = { id: newId(), type: tool, at: point, target: element && rect ? anchor(element, rect) : null, note: '' };
      hover = undefined;
      refresh();
    }
    paint();
  }, { signal });
  canvas.addEventListener('pointermove', event => {
    if (moving) {
      const point = documentPoint(event);
      drag = moved(moving.item, { x: point.x - moving.from.x, y: point.y - moving.from.y });
    } else if (drag?.type === 'rect' || drag?.type === 'arrow') drag = { ...drag, to: documentPoint(event) };
    else if ((tool === 'pair' && first) || (tool === 'callout' && !editing && !event.altKey)) pendingHover = clientPoint(event);
    else return;
    paint();
  }, { signal });
  canvas.addEventListener('pointerleave', () => {
    hovered = null;
    hover = pendingHover = pairPreview = undefined;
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
    if (tool !== 'select' || editing || busy) return;
    const item = hit(surface.ctx, items, { x: event.clientX + scrollX, y: event.clientY + scrollY });
    if (item && isComment(item)) {
      editing = item;
      refresh();
    }
  }, { signal });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (editing) finishNote(null);
      else if (panel) togglePanel(null);
      else if (first) {
        first = null;
        pairPreview = undefined;
        paint();
      }
      else if (selected) { selected = undefined; paint(); }
      else if (tool !== 'select') choose('select');
      else exit();
    } else if (!editing && !busy && !(event.composedPath()[0] instanceof HTMLInputElement)) {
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
  window.addEventListener('resize', () => { surface.resize(); paint(); }, { signal });
  window.addEventListener('scroll', () => {
    hover = pendingHover = undefined;
    hovered = null;
    pairPreview = undefined;
    if (surface.mode === 'viewport' || tool === 'callout' || tool === 'pair') paint();
  }, { signal, passive: true });
  theme.addEventListener('change', () => { content.dataset.theme = theme.matches ? 'dark' : 'light'; }, { signal });
  const observer = new ResizeObserver(() => { surface.resize(); paint(); });
  observer.observe(document.documentElement);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  close = exit;
  badge();
  void chrome.storage.local.get('settings').then(({ settings: value }) => {
    settings = readSettings(value);
    if (!signal.aborted) refresh();
  }, () => undefined);
  refresh();
  paint();
}

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message?.type === 'toggle') {
    toggle();
    respond(true);
  }
});
toggle();
