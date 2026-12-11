import { t } from '../shared/i18n';
import { bounds, contains, isNote, noteLabelRect, numbered, shift, type Annotation, type Comment, type Point, type Rect, type Pair } from '../shared/annotations';

import { drawFirst, drawPair, pairBounds, pairLabel, pairTitle } from './pair-ink';
import { maxPixelBytes } from '../shared/capture';

import { defaults } from '../shared/settings';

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

export const labelHeight = 34;
const labelFont = '600 17px system-ui';
const numberFont = '750 20px system-ui';
const labelPad = 9;

function numberWidth(ctx: CanvasRenderingContext2D, number?: number) {
  if (number === undefined) return 0;
  ctx.font = numberFont;
  return Math.max(labelHeight, Math.ceil(ctx.measureText(String(number)).width) + 15);
}

export function labelWidth(ctx: CanvasRenderingContext2D, text: string, number?: number) {
  const badge = numberWidth(ctx, number);
  ctx.font = labelFont;
  const max = Math.max(badge + 2 * labelPad + 18, Math.min(480, innerWidth - 8));
  return text ? Math.min(max, badge + Math.ceil(ctx.measureText(text).width) + 2 * labelPad) : badge;
}

export function label(ctx: CanvasRenderingContext2D, at: Point, text: string, number?: number) {
  if (!text && number === undefined) return;
  ctx.save();
  const w = labelWidth(ctx, text, number);
  const badge = numberWidth(ctx, number);
  const top = at.y - labelHeight / 2;
  const ink = ctx.strokeStyle === defaults.annotationColor ? '#a51f32' : ctx.strokeStyle;
  const rgb = Number.parseInt(String(ink).slice(1), 16);
  const luminance = (channel: number) => channel <= 10 ? channel / 3294.6 : ((channel / 255 + 0.055) / 1.055) ** 2.4;
  const brightness = luminance(rgb >> 16) * 0.2126 + luminance((rgb >> 8) & 255) * 0.7152 + luminance(rgb & 255) * 0.0722;
  const textColor = brightness > 0.179 ? '#000' : '#fff';
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.roundRect(at.x, top, w, labelHeight, 6);
  ctx.fill();
  ctx.textBaseline = 'middle';
  if (number !== undefined) {
    ctx.fillStyle = textColor;
    ctx.beginPath();
    ctx.roundRect(at.x + 3, top + 3, badge - 6, labelHeight - 6, 4);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.fillText(String(number), at.x + badge / 2, at.y);
  }
  if (text) {
    ctx.fillStyle = textColor;
    ctx.font = labelFont;
    ctx.textAlign = 'left';
    const width = w - badge - 2 * labelPad;
    let caption = text;
    if (ctx.measureText(text).width > width) {
      const characters = Array.from(text);
      let low = 0;
      let high = characters.length;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (ctx.measureText(characters.slice(0, middle).join('') + '…').width <= width) low = middle;
        else high = middle - 1;
      }
      caption = characters.slice(0, low).join('') + '…';
    }
    ctx.fillText(caption, at.x + badge + labelPad, at.y);
  }
  ctx.restore();
}

export function noteAt(item: Extract<Annotation, { at: Point }>): Point {
  const rect = noteLabelRect(item);
  if (!rect) return item.at;
  const { x, y } = rect;
  const half = labelHeight / 2;
  return shift({ x, y: y - labelHeight - 2 < scrollY ? y + half + 2 : y - half - 2 }, item.offset ?? { x: 0, y: 0 });
}

export function boundsOf(item: Annotation): Rect {
  if (item.type === 'pair') return pairBounds(item);
  if (isNote(item)) return noteLabelRect(item) ?? { ...item.at, w: 0, h: 0 };
  return bounds(item.from, item.to);
}

function labelBounds(ctx: CanvasRenderingContext2D, at: Point, text: string, number?: number): Rect {
  return { x: at.x, y: at.y - labelHeight / 2, w: labelWidth(ctx, text, number), h: labelHeight };
}

export function commentBounds(ctx: CanvasRenderingContext2D, item: Comment, number?: number) {
  if (item.type === 'pair') {
    const text = pairTitle(item);
    return labelBounds(ctx, pairLabel(item, labelWidth(ctx, text, number)), text, number);
  }
  return labelBounds(ctx, noteAt(item), item.note, number);
}

const hitPadding = 7;

function hitsOutline(rect: Rect, point: Point) {
  return contains(rect, point, hitPadding) && !contains(rect, point, -hitPadding);
}

function hitsArrow(from: Point, to: Point, point: Point) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const fraction = ((point.x - from.x) * dx + (point.y - from.y) * dy) / (dx ** 2 + dy ** 2 || 1);
  const along = Math.max(0, Math.min(1, fraction));
  return Math.hypot(point.x - (from.x + along * dx), point.y - (from.y + along * dy)) <= hitPadding;
}

export function hit(ctx: CanvasRenderingContext2D, items: Annotation[], point: Point) {
  const numbers = new Map(numbered(items).map(item => [item.id, item.n]));
  return items.findLast(item => {
    const number = numbers.get(item.id) ?? undefined;
    if (item.type === 'pair') {
      return contains(commentBounds(ctx, item, number), point, 4)
        || hitsOutline(item.a.rect, point) || hitsOutline(item.b.rect, point);
    }
    if (isNote(item)) {
      return contains(commentBounds(ctx, item, number), point, 3)
        || (item.target !== null && hitsOutline(item.target.rect, point));
    }
    return item.type === 'arrow' ? hitsArrow(item.from, item.to, point) : hitsOutline(boundsOf(item), point);
  });
}

export function makeCanvas(shadow: ShadowRoot) {
  const canvas = document.createElement('canvas');
  canvas.className = 'ink';
  shadow.append(canvas);
  const context = canvas.getContext('2d');
  if (!context) throw new Error(t('canvasFailed'));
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
    const width = Math.max(1, Math.floor(size.width * ratio));
    const height = Math.max(1, Math.floor(size.height * ratio));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    canvas.dataset.mode = mode;
  }

  function paint(items: Annotation[], color: string, preview?: Annotation, hover?: Rect, selected?: string, relationship?: { first: Rect; preview?: Pair }) {
    ctx.resetTransform();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(canvas.width / size.width, 0, 0, canvas.height / size.height, 0, 0);
    if (mode === 'viewport') ctx.translate(-scrollX, -scrollY);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    const ink = preview ? (items.some(item => item.id === preview.id)
      ? items.map(item => item.id === preview.id ? preview : item)
      : [...items, preview]) : items;
    const numbers = new Map(numbered(ink).map(item => [item.id, item.n]));
    for (const item of ink) {
      const n = numbers.get(item.id) ?? undefined;
      if (item.type === 'pair') {
        drawPair(ctx, item, n, item === preview);
      } else if (isNote(item)) {
        if (item.target) outline(ctx, item.target.rect);
        label(ctx, noteAt(item), item.note, n);
      } else if (item.type === 'rect') {
        outline(ctx, bounds(item.from, item.to));
      } else {
        arrow(ctx, item.from, item.to);
      }
      if (item.id === selected) {
        const r = isNote(item) && !noteLabelRect(item)
          ? labelBounds(ctx, noteAt(item), item.note, n)
          : boundsOf(item);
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
    if (relationship?.preview) drawPair(ctx, relationship.preview, undefined, true);
    else if (relationship) drawFirst(ctx, relationship.first);
    if (hover) {
      ctx.save();
      ctx.globalAlpha = 0.13;
      ctx.fillStyle = color;
      ctx.fillRect(hover.x, hover.y, hover.w, hover.h);
      ctx.restore();
      outline(ctx, hover);
    }
  }

  resize();
  return { canvas, ctx, resize, paint, get mode() { return mode; } };
}
