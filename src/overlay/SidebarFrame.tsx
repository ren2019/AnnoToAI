import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import type { Rect } from '../shared/annotations';

type Props = {
  hidden: boolean;
  settingsOpen: boolean;
  layout: Rect | null;
  save: (layout: Rect) => void;
  children: ReactNode;
};

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

export function SidebarFrame({ hidden, settingsOpen, layout, save, children }: Props) {
  const gesture = useRef<{ id: number; x: number; y: number; bounds: DOMRect; resize: -1 | 0 | 1 } | null>(null);
  const [preview, setPreview] = useState<Rect | null>(null);
  const rect = preview ?? layout;
  const style: (CSSProperties & Record<`--sidebar-${string}`, string>) | undefined = rect ? {
    '--sidebar-x': `${rect.x}px`, '--sidebar-y': `${rect.y}px`,
    '--sidebar-width': `${rect.w}px`, '--sidebar-height': `${rect.h}px`,
  } : undefined;

  function move(event: PointerEvent) {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return null;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!dx && !dy) return null;
    const { left, top, width, height } = start.bounds;
    const { clientWidth, clientHeight } = document.documentElement;
    if (start.resize) {
      const maxWidth = (start.resize < 0 ? left + width : clientWidth - left) - 4;
      const maxHeight = clientHeight - top - 4;
      const w = clamp(width + dx * start.resize, Math.min(180, maxWidth), maxWidth);
      return { x: start.resize < 0 ? left + width - w : left, y: top, w,
        h: clamp(height + dy, Math.min(240, maxHeight), maxHeight) };
    }
    return {
      x: clamp(left + dx, 4, clientWidth - width - 4),
      y: clamp(top + dy, 4, clientHeight - height - 4),
      w: width, h: height,
    };
  }

  return <div className="sidebar-frame" hidden={hidden} data-settings={settingsOpen} style={style}
    onPointerDown={event => {
      if (settingsOpen || event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return;
      const resize = event.target.matches('.sidebar-resize.left') ? -1 : event.target.matches('.sidebar-resize') ? 1 : 0;
      if (!resize && (!event.target.closest('.sidebar-header') || event.target.closest('button'))) return;
      const frame = event.currentTarget;
      gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, bounds: frame.getBoundingClientRect(), resize };
      frame.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => { if (gesture.current?.id === event.pointerId) setPreview(move(event)); }}
    onPointerUp={event => {
      const next = move(event);
      if (next) save(next);
    }}
    onLostPointerCapture={() => { gesture.current = null; setPreview(null); }}>
    {children}
    {!settingsOpen && <>
      <span className="sidebar-resize left" aria-hidden="true" />
      <span className="sidebar-resize right" aria-hidden="true" />
    </>}
  </div>;
}
