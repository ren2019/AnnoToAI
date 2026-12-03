import magpie from '@magpie-ui/react/styles.css?inline';
import { createRoot } from 'react-dom/client';
import { App, type Tool } from './App';
import { makeCanvas, hit } from './canvas';
import layout from './overlay.css?inline';
import { type Annotation, type Note, type Point, type Rect, type Shape } from '../shared/annotations';
import { bundleFiles } from '../shared/download';
import { defaults, readSettings, type Settings } from '../shared/settings';
import { environment } from '../shared/env';
import { markdown, pageExport } from '../shared/export';
import { copyBundle, type ExportBundle } from '../shared/clipboard';
import { send, type Capture } from '../shared/messages';
import { anchor, documentRect, elementAt, pickRect } from '../shared/selector';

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
  let editing: Note | null = null;
  let drag: Shape | undefined;
  let hover: Rect | undefined;
  let hovered: Element | null = null;
  let pendingHover: Point | undefined;
  let frame = 0;
  let busy = false;
  let status = '';
  let capturing = false;
  let settings = defaults;
  let settingsOpen = false;

  function refresh() {
    root.render(<App tool={tool} choose={choose} editing={editing?.type ?? null} finishNote={finishNote} exit={exit}
      copy={copy} busy={busy} status={status} save={save} settings={settings} setFormat={setFormat}
      settingsOpen={settingsOpen} toggleSettings={toggleSettings} />);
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
        hover = rect ? documentRect(rect) : undefined;
      }
      surface.paint(items, drag, hover, selected);
    });
  }

  async function collect(): Promise<ExportBundle> {
    const annotations = items;
    const page = { title: document.title || location.hostname, url: location.href, capturedAt: new Date().toISOString() };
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
      return { data, png, text: markdown(data) };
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
    status = '';
    const bundle = collect();
    const write = copyBundle(bundle);
    refresh();
    void Promise.all([bundle, write]).then(() => {
      status = '已复制图片和文字';
    }, error => {
      status = error instanceof Error ? error.message : String(error);
    }).finally(() => {
      busy = false;
      if (!signal.aborted) refresh();
    });
  }

  function save() {
    if (busy || editing) return;
    busy = true;
    status = '';
    const format = settings.format;
    void collect().then(bundle => send<string>({ type: 'save', format, files: bundleFiles(bundle) })).then(() => {
      status = format === 'zip' ? '已另存 ZIP' : '已另存散文件';
    }, error => {
      status = error instanceof Error ? error.message : String(error);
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

  function toggleSettings() {
    settingsOpen = !settingsOpen;
    refresh();
  }

  function choose(next: Tool) {
    settingsOpen = false;
    tool = next;
    selected = undefined;
    editing = null;
    hover = undefined;
    hovered = null;
    pendingHover = undefined;
    surface.canvas.style.cursor = next === 'select' ? 'default' : 'crosshair';
    refresh();
    paint();
  }

  function finishNote(value: string | null) {
    if (editing && value !== null && (editing.type !== 'text' || value.trim())) {
      items = [...items, { ...editing, note: value.trim() }];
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
  }

  function deleteSelected() {
    items = items.filter(item => item.id !== selected);
    selected = undefined;
    paint();
  }

  const documentPoint = (event: PointerEvent): Point => ({ x: event.clientX + scrollX, y: event.clientY + scrollY });
  const clientPoint = (event: PointerEvent): Point => ({ x: event.clientX, y: event.clientY });
  const canvas = surface.canvas;
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || editing || busy) return;
    if (settingsOpen) {
      settingsOpen = false;
      refresh();
      return;
    }
    event.preventDefault();
    const point = documentPoint(event);
    if (tool === 'rect' || tool === 'arrow') {
      drag = { id: crypto.randomUUID(), type: tool, from: point, to: point };
      canvas.setPointerCapture(event.pointerId);
    } else if (tool === 'select') {
      selected = hit(surface.ctx, items, point)?.id;
    } else {
      const element = event.altKey ? null : elementAt(canvas, clientPoint(event));
      const rect = pickRect(element);
      editing = { id: crypto.randomUUID(), type: tool, at: point, target: element && rect ? anchor(element, rect) : null, note: '' };
      hover = undefined;
      refresh();
    }
    paint();
  }, { signal });
  canvas.addEventListener('pointermove', event => {
    if (drag) drag = { ...drag, to: documentPoint(event) };
    else if (tool === 'callout' && !editing && !event.altKey) pendingHover = clientPoint(event);
    else return;
    paint();
  }, { signal });
  canvas.addEventListener('pointerleave', () => {
    hovered = null;
    hover = pendingHover = undefined;
    paint();
  }, { signal });
  canvas.addEventListener('pointerup', event => {
    if (!drag) return;
    const to = documentPoint(event);
    if (Math.hypot(to.x - drag.from.x, to.y - drag.from.y) >= 3) items = [...items, { ...drag, to }];
    drag = undefined;
    paint();
  }, { signal });
  canvas.addEventListener('pointercancel', () => { drag = undefined; paint(); }, { signal });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (editing) finishNote(null);
      else if (settingsOpen) toggleSettings();
      else if (selected) { selected = undefined; paint(); }
      else if (tool !== 'select') choose('select');
      else exit();
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && selected && !editing) {
      event.preventDefault();
      deleteSelected();
    }
  }, { signal, capture: true });
  window.addEventListener('resize', () => { surface.resize(); paint(); }, { signal });
  window.addEventListener('scroll', () => {
    hover = pendingHover = undefined;
    hovered = null;
    if (surface.mode === 'viewport' || tool === 'callout') paint();
  }, { signal, passive: true });
  theme.addEventListener('change', () => { content.dataset.theme = theme.matches ? 'dark' : 'light'; }, { signal });
  const observer = new ResizeObserver(() => { surface.resize(); paint(); });
  observer.observe(document.documentElement);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  close = exit;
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
