import { bounds, contains, isNote, marker, numbered, shift, type Annotation, type Point, type Rect, type Pair } from '../shared/annotations';

import { drawFirst, drawPair, pairBounds, pairLabel, pairTitle } from './pair-ink';
import { maxPixelBytes } from '../shared/capture';

export const color = '#e8404a';

export function canvasMode(width: number, height: number, dpr: number) {
  return height > 20000 || width > 20000 || width * height * dpr ** 2 * 4 > maxPixelBytes ? 'viewport' : 'document';
}

export function documentSize() {
  const root = document.documentElement;
  return { width: Math.max(root.scrollWidth, root.clientWidth), height: Math.max(root.scrollHeight, root.clientHeight) };
}

function line(ctx: CanvasRenderingContext2D, from: Point, to: Point) {
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
}

export function arrow(ctx: CanvasRenderingContext2D, from: Point, to: Point, head = 10) {
  line(ctx, from, to);
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  for (const offset of [-0.5, 0.5]) {
    line(ctx, to, { x: to.x - head * Math.cos(angle + offset), y: to.y - head * Math.sin(angle + offset) });
  }
}

export function outline(ctx: CanvasRenderingContext2D, r: Rect) {
  ctx.strokeRect(r.x, r.y, r.w, r.h);
}

const labelFont = '600 14px system-ui';

export function labelWidth(ctx: CanvasRenderingContext2D, text: string) {
  ctx.font = labelFont;
  return Math.min(320, Math.ceil(ctx.measureText(text).width) + 14);
}

export function label(ctx: CanvasRenderingContext2D, at: Point, text: string) {
  ctx.save();
  const w = labelWidth(ctx, text);
  ctx.fillStyle = '#a51f32';
  ctx.beginPath();
  ctx.roundRect(at.x, at.y - 12, w, 24, 5);
  ctx.fill();
  ctx.fillStyle = 'white';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, at.x + 7, at.y, w - 14);
  ctx.restore();
}

export function noteAt(item: Extract<Annotation, { at: Point }>): Point {
  if (item.type === 'callout' && item.target) {
    const { x, y } = item.target.rect;
    return shift({ x, y: y - 13 < scrollY ? y + 13 : y - 13 }, item.offset ?? { x: 0, y: 0 });
  }
  return item.at;
}

export function boundsOf(item: Annotation): Rect {
  if (item.type === 'pair') return pairBounds(item);
  if (isNote(item)) return item.type === 'callout' && item.target ? item.target.rect : { ...item.at, w: 0, h: 0 };
  return bounds(item.from, item.to);
}

export function hit(ctx: CanvasRenderingContext2D, items: Annotation[], point: Point) {
  const numbers = new Map(numbered(items).map(item => [item.id, item.n]));
  return items.findLast(item => {
    if (item.type === 'pair') {
      const text = pairTitle(item, marker(numbers.get(item.id) ?? 1));
      const width = labelWidth(ctx, text);
      const at = pairLabel(item, width);
      return contains({ ...at, y: at.y - 12, w: width, h: 24 }, point, 4)
        || contains(item.a.rect, point, 5) || contains(item.b.rect, point, 5);
    }
    if (isNote(item)) {
      const at = noteAt(item);
      const text = item.type === 'text' ? item.note : [marker(numbers.get(item.id) ?? 1), item.note].filter(Boolean).join(' ');
      if (contains({ x: at.x, y: at.y - 12, w: labelWidth(ctx, text), h: 24 }, point, 3)) return true;
    }
    return contains(boundsOf(item), point, 7);
  });
}

export function makeCanvas(shadow: ShadowRoot) {
  const canvas = document.createElement('canvas');
  canvas.className = 'ink';
  shadow.append(canvas);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法创建标注画布');
  const ctx = context;
  let mode: 'viewport' | 'document' = 'document';
  let size = { width: innerWidth, height: innerHeight };
  let ratio = 1;

  function resize() {
    canvas.style.width = '0px';
    canvas.style.height = '0px';
    const document = documentSize();
    mode = canvasMode(document.width, document.height, devicePixelRatio);
    size = mode === 'viewport'
      ? { width: canvas.ownerDocument.documentElement.clientWidth, height: canvas.ownerDocument.documentElement.clientHeight }
      : document;
    ratio = Math.min(devicePixelRatio, Math.sqrt(maxPixelBytes / (size.width * size.height * 4)));
    canvas.style.position = mode === 'viewport' ? 'fixed' : 'absolute';
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;
    canvas.width = Math.max(1, Math.floor(size.width * ratio));
    canvas.height = Math.max(1, Math.floor(size.height * ratio));
    canvas.dataset.mode = mode;
  }

  function paint(items: Annotation[], preview?: Annotation, hover?: Rect, selected?: string, relationship?: { first: Rect; preview?: Pair }) {
    ctx.resetTransform();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(canvas.width / size.width, 0, 0, canvas.height / size.height, 0, 0);
    if (mode === 'viewport') ctx.translate(-scrollX, -scrollY);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    const numbers = new Map(numbered(items).map(item => [item.id, item.n]));
    const ink = preview ? (items.some(item => item.id === preview.id)
      ? items.map(item => item.id === preview.id ? preview : item)
      : [...items, preview]) : items;
    for (const item of ink) {
      if (item.type === 'pair') {
        drawPair(ctx, item, marker(numbers.get(item.id) ?? 1));
      } else if (isNote(item)) {
        if (item.type === 'callout' && item.target) outline(ctx, item.target.rect);
        const n = numbers.get(item.id) ?? 1;
        label(ctx, noteAt(item), item.type === 'text' ? item.note : [marker(n), item.note].filter(Boolean).join(' '));
      } else if (item.type === 'rect') {
        outline(ctx, bounds(item.from, item.to));
      } else {
        arrow(ctx, item.from, item.to);
      }
      if (item.id === selected) {
        const r = boundsOf(item);
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = '#fff';
        outline(ctx, { x: r.x - 4, y: r.y - 4, w: r.w + 8, h: r.h + 8 });
        ctx.strokeStyle = color;
        ctx.lineDashOffset = 4;
        outline(ctx, { x: r.x - 4, y: r.y - 4, w: r.w + 8, h: r.h + 8 });
        ctx.restore();
      }
    }
    if (relationship?.preview) drawPair(ctx, relationship.preview, '');
    else if (relationship) drawFirst(ctx, relationship.first);
    if (hover) {
      ctx.fillStyle = 'rgb(232 64 74 / 13%)';
      ctx.fillRect(hover.x, hover.y, hover.w, hover.h);
      outline(ctx, hover);
    }
  }

  resize();
  return { canvas, ctx, resize, paint, get mode() { return mode; } };
}
