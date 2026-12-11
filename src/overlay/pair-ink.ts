import { bounds, shift, type Pair, type Point, type Rect } from '../shared/annotations';
import { alignmentText, intersect, relationText } from '../shared/relation';
import { arrow, label, labelHeight, labelWidth, outline } from './canvas';

function nearest(a: Rect, b: Rect) {
  function axis(a1: number, a2: number, b1: number, b2: number) {
    if (a2 <= b1) return [a2, b1];
    if (b2 <= a1) return [a1, b2];
    const middle = (Math.max(a1, b1) + Math.min(a2, b2)) / 2;
    return [middle, middle];
  }
  const [ax, bx] = axis(a.x, a.x + a.w, b.x, b.x + b.w);
  const [ay, by] = axis(a.y, a.y + a.h, b.y, b.y + b.h);
  return { from: { x: ax, y: ay }, to: { x: bx, y: by } };
}

export function pairLabel(item: Pair, textWidth: number) {
  const { a, b } = item;
  const { from, to } = nearest(a.rect, b.rect);
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const all = pairBounds(item);
  const x = Math.max(scrollX + 4, Math.min(scrollX + innerWidth - textWidth - 4, middle.x - textWidth / 2));
  const half = labelHeight / 2;
  const above = all.y - half - 3;
  const below = all.y + all.h + half + 3;
  const fits = (y: number) => y >= scrollY + half && y <= scrollY + innerHeight - half;
  const free = [a.rect, b.rect].every(r => {
    const overlap = intersect(r, { x, y: middle.y - half, w: textWidth, h: labelHeight });
    return overlap.w <= 0 || overlap.h <= 0;
  });
  const y = fits(middle.y) && free ? middle.y : fits(above) ? above : fits(below) ? below : Math.max(scrollY + half, Math.min(scrollY + innerHeight - half, middle.y));
  return shift({ x, y }, item.offset ?? { x: 0, y: 0 });
}

export function pairBounds(item: Pair) {
  const { a, b } = item;
  return bounds(
    { x: Math.min(a.rect.x, b.rect.x), y: Math.min(a.rect.y, b.rect.y) },
    { x: Math.max(a.rect.x + a.rect.w, b.rect.x + b.rect.w), y: Math.max(a.rect.y + a.rect.h, b.rect.y + b.rect.h) },
  );
}

function drawAnchor(ctx: CanvasRenderingContext2D, rect: Rect, name: string, corner: 'left' | 'right', highlight = false) {
  if (highlight) {
    ctx.save();
    ctx.globalAlpha = 0.17;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.restore();
  }
  outline(ctx, rect);
  const x = corner === 'left' ? rect.x : rect.x + rect.w - labelWidth(ctx, name);
  label(ctx, { x, y: Math.max(scrollY, rect.y) + labelHeight / 2 }, name);
}

export function pairTitle(item: Pair) {
  return [relationText(item.relation), ...alignmentText(item.relation), item.note].filter(Boolean).join(' · ');
}

export function drawPair(ctx: CanvasRenderingContext2D, item: Pair, number?: number, highlight = false) {
  const { a, b, relation } = item;
  const title = pairTitle(item);
  drawAnchor(ctx, a.rect, 'A', 'left', highlight);
  drawAnchor(ctx, b.rect, 'B', 'right', highlight);
  if (relation.overlap) {
    const r = intersect(a.rect, b.rect);
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.globalAlpha = 0.35;
    for (let x = r.x - r.h; x < r.x + r.w; x += 8) {
      stroke(ctx, { x, y: r.y + r.h }, { x: x + r.h, y: r.y });
    }
    ctx.restore();
  } else {
    const { from, to } = nearest(a.rect, b.rect);
    ctx.save();
    ctx.setLineDash([4, 3]);
    arrow(ctx, from, to, 6);
    arrow(ctx, to, from, 6);
    ctx.restore();
  }
  ctx.save();
  ctx.globalAlpha = 0.7;
  for (const edge of relation.align) {
    const edgeX = edge === 'left' ? a.rect.x : edge === 'right' ? a.rect.x + a.rect.w : a.rect.x + a.rect.w / 2;
    const edgeY = edge === 'top' ? a.rect.y : edge === 'bottom' ? a.rect.y + a.rect.h : a.rect.y + a.rect.h / 2;
    const overall = pairBounds(item);
    if (edge === 'left' || edge === 'right' || edge === 'centerX') {
      const y = overall.y + overall.h / 2;
      stroke(ctx, { x: edgeX, y: y - 14 }, { x: edgeX, y: y + 14 });
    } else {
      const x = overall.x + overall.w / 2;
      stroke(ctx, { x: x - 14, y: edgeY }, { x: x + 14, y: edgeY });
    }
  }
  ctx.restore();
  label(ctx, pairLabel(item, labelWidth(ctx, title, number)), title, number);
}

function stroke(ctx: CanvasRenderingContext2D, from: Point, to: Point) {
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
}

export function drawFirst(ctx: CanvasRenderingContext2D, rect: Rect) {
  drawAnchor(ctx, rect, 'A', 'left', true);
}
