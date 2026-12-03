import type { Anchor, Point, Rect } from './annotations';

function segment(element: Element) {
  const tag = CSS.escape(element.localName);
  const classes = Array.from(element.classList)
    .filter(name => !/^(is-|has-|active$|selected$|hover$|focus$|disabled$|css-|sc-)/.test(name))
    .slice(0, 2)
    .map(name => '.' + CSS.escape(name));
  return tag + classes.join('');
}

export function uniqueElement(selector: string) {
  if (!selector) return null;
  try {
    const matches = document.querySelectorAll(selector);
    return matches.length === 1 ? matches[0] : null;
  } catch {
    return null;
  }
}

export function locate(element: Element) {
  const path: string[] = [];
  let cursor: Element | null = element;
  for (let depth = 0; cursor && depth < 4; depth++, cursor = cursor.parentElement) {
    path.unshift(segment(cursor));
  }
  if (element.id) {
    const id = '#' + CSS.escape(element.id);
    if (uniqueElement(id) === element) return { selector: id, path: path.join(' > ') };
  }
  const ancestors: string[] = [];
  for (cursor = element; cursor; cursor = cursor.parentElement) {
    const siblings = Array.from(cursor.parentElement?.children ?? []).filter(node => node.localName === cursor?.localName);
    const plain = [segment(cursor), ...ancestors].join(' > ');
    if (uniqueElement(plain) === element) return { selector: plain, path: path.join(' > ') };
    ancestors.unshift(segment(cursor) + (siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(cursor) + 1})` : ''));
    const indexed = ancestors.join(' > ');
    if (uniqueElement(indexed) === element) return { selector: indexed, path: path.join(' > ') };
  }
  return { selector: '', path: path.join(' > ') };
}

export function documentRect(rect: DOMRect): Rect {
  return { x: rect.left + scrollX, y: rect.top + scrollY, w: rect.width, h: rect.height };
}

export function anchor(element: Element, rect = element.getBoundingClientRect()): Anchor {
  const tag = element.localName;
  const text = (element.getAttribute('aria-label') || element.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  return { ...locate(element), rect: documentRect(rect), text, tag };
}

export function elementAt(canvas: HTMLCanvasElement, point: Point) {
  canvas.style.pointerEvents = 'none';
  try {
    const element = document.elementFromPoint(point.x, point.y);
    return element && element !== document.body && element !== document.documentElement ? element : null;
  } finally {
    canvas.style.removeProperty('pointer-events');
  }
}

export function pickRect(element: Element | null) {
  const rect = element?.getBoundingClientRect();
  if (!rect || !rect.width || !rect.height) return null;
  const width = Math.max(0, Math.min(innerWidth, rect.right) - Math.max(0, rect.left));
  const height = Math.max(0, Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top));
  return width * height < innerWidth * innerHeight * 0.8 ? rect : null;
}
