import type { Rect } from './annotations';
import { t } from './i18n.ts';

function gap(a1: number, a2: number, b1: number, b2: number) {
  if (a2 <= b1) return b1 - a2;
  if (b2 <= a1) return a1 - b2;
  return null;
}

const round = (value: number) => Math.round(value * 10) / 10;
const dimensionDelta = (value: number) => Math.abs(value) >= 2 ? round(value) : 0;
const labels = {
  left: 'alignLeft', right: 'alignRight', top: 'alignTop', bottom: 'alignBottom', centerX: 'alignCenterX', centerY: 'alignCenterY',
} as const;

export type Alignment = keyof typeof labels;
export type Relation = {
  axis: 'horizontal' | 'vertical' | 'diagonal' | 'overlap';
  gap: { x: number | null; y: number | null };
  overlap: { w: number; h: number } | null;
  align: Alignment[];
  sizeDelta: { w: number; h: number };
  computedAt: string;
  stale: boolean;
  contains?: true;
  bbox?: true;
};

export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y };
}

export function measure(a: Rect, b: Rect, computedAt: string, bbox = false): Relation {
  const x = gap(a.x, a.x + a.w, b.x, b.x + b.w);
  const y = gap(a.y, a.y + a.h, b.y, b.y + b.h);
  const axis = x === null ? y === null ? 'overlap' : 'vertical' : y === null ? 'horizontal' : 'diagonal';
  const aligned: [Alignment, number][] = [
    ['left', a.x - b.x],
    ['right', a.x + a.w - b.x - b.w],
    ['top', a.y - b.y],
    ['bottom', a.y + a.h - b.y - b.h],
    ['centerX', a.x + a.w / 2 - b.x - b.w / 2],
    ['centerY', a.y + a.h / 2 - b.y - b.h / 2],
  ];
  const overlap = axis === 'overlap' ? intersect(a, b) : null;
  const contained = overlap && ((overlap.w === a.w && overlap.h === a.h) || (overlap.w === b.w && overlap.h === b.h));
  return {
    axis,
    gap: { x: x === null ? null : round(x), y: y === null ? null : round(y) },
    overlap: overlap && { w: round(overlap.w), h: round(overlap.h) },
    align: aligned.filter(([, distance]) => Math.abs(distance) <= 1).slice(0, 2).map(([name]) => name),
    sizeDelta: { w: dimensionDelta(b.w - a.w), h: dimensionDelta(b.h - a.h) },
    computedAt,
    stale: false,
    ...(contained ? { contains: true } : {}),
    ...(bbox ? { bbox: true } : {}),
  };
}

export function relationText(relation: Relation) {
  const { x, y } = relation.gap;
  const px = (number: number | null) => `${Math.round(number ?? 0)}px`;
  if (relation.overlap) return t('overlap', Math.round(relation.overlap.w), px(relation.overlap.h));
  if (relation.axis === 'diagonal') return t('diagonal', px(x), px(y));
  return relation.axis === 'horizontal' ? t('horizontalGap', px(x)) : t('verticalGap', px(y));
}

export function alignmentText(relation: Relation) {
  return relation.align.map(name => t(labels[name]));
}
