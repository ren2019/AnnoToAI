import type { Relation } from './relation';

export type Point = { x: number; y: number };
export type Rect = Point & { w: number; h: number };
export type Anchor = {
  selector: string;
  path: string;
  text: string;
  rect: Rect;
  tag: string;
  bbox?: true;
};
export type Shape = { id: string; type: 'rect' | 'arrow'; from: Point; to: Point };
export type Note = { id: string; type: 'callout' | 'text'; at: Point; target: Anchor | null; note: string; offset?: Point };
export type Pair = { id: string; type: 'pair'; a: Anchor; b: Anchor; relation: Relation; note: string; offset?: Point };
export type Comment = Note | Pair;
export type Annotation = Shape | Comment;

export function isComment(item: Annotation): item is Comment {
  return item.type !== 'rect' && item.type !== 'arrow';
}

export function isNote(item: Annotation): item is Note {
  return item.type === 'callout' || item.type === 'text';
}

export function noteLabelRect(item: Note) {
  // Earlier text labels were positioned directly at their saved click point.
  return item.type === 'callout' || item.offset ? item.target?.rect : undefined;
}

export function numbered(items: readonly Annotation[]) {
  let n = 0;
  return items.flatMap(item => isComment(item) ? [{ ...item, n: item.type === 'text' ? null : ++n }] : []);
}

export function marker(n: number) {
  return n <= 20 ? String.fromCodePoint(0x245f + n) : `(${n})`;
}

export function bounds(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export function contains(r: Rect, p: Point, pad = 0) {
  return r.x - pad <= p.x && p.x <= r.x + r.w + pad && r.y - pad <= p.y && p.y <= r.y + r.h + pad;
}

export function newId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
}

export function shift(point: Point, delta: Point): Point {
  return { x: point.x + delta.x, y: point.y + delta.y };
}

export function moved(item: Annotation, delta: Point): Annotation {
  if (item.type === 'pair') return { ...item, offset: shift(item.offset ?? { x: 0, y: 0 }, delta) };
  if (isNote(item)) return noteLabelRect(item)
    ? { ...item, offset: shift(item.offset ?? { x: 0, y: 0 }, delta) }
    : { ...item, at: shift(item.at, delta) };
  return { ...item, from: shift(item.from, delta), to: shift(item.to, delta) };
}
