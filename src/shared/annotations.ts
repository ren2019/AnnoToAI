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
export type Note = { id: string; type: 'callout' | 'text'; at: Point; target: Anchor | null; note: string };
export type Annotation = Shape | Note;

export function isNote(item: Annotation): item is Note {
  return item.type === 'callout' || item.type === 'text';
}

export function numbered(items: readonly Annotation[]) {
  let n = 0;
  return items.flatMap(item => isNote(item) ? [{ ...item, n: ++n }] : []);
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
