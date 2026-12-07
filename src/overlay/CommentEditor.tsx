import { Button, Textarea } from '@magpie-ui/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Comment, Rect } from '../shared/annotations';
import { commentMaxLength } from '../shared/comment-history';
import { t } from '../shared/i18n';

type Props = {
  comment: Comment;
  container: HTMLElement;
  anchor: () => Rect | undefined;
  loadHistory: () => Promise<string[]>;
  preview: (value: string) => void;
  finish: (value: string | null) => void;
};

const inset = 12;
const gap = 8;

function place(editor: HTMLFormElement, anchor: Rect, container: HTMLElement) {
  const root = document.documentElement;
  const sidebar = container.querySelector('.annotation-sidebar:not([hidden])')?.getBoundingClientRect();
  const toolbar = container.querySelector('.dock')?.getBoundingClientRect();
  const sidebarLeft = sidebar ? sidebar.left - gap : root.clientWidth - inset;
  const right = sidebarLeft - inset >= 240 ? sidebarLeft : root.clientWidth - inset;
  const bottom = root.clientHeight - inset;
  editor.style.maxWidth = `${Math.max(0, right - inset)}px`;
  const { width, height } = editor.getBoundingClientRect();
  const clamp = (value: number, end: number) => Math.max(inset, Math.min(value, end));
  const leftOfInk = anchor.x - scrollX;
  const topOfInk = anchor.y - scrollY;
  const rightOfInk = leftOfInk + anchor.w;
  const bottomOfInk = topOfInk + anchor.h;
  const candidates = [
    { x: leftOfInk, y: bottomOfInk + gap },
    { x: leftOfInk, y: topOfInk - gap - height },
    { x: rightOfInk + gap, y: topOfInk },
    { x: leftOfInk - gap - width, y: topOfInk },
  ];
  const overlap = (x: number, y: number, left: number, top: number, right: number, bottom: number) =>
    Math.max(0, Math.min(x + width, right) - Math.max(x, left))
    * Math.max(0, Math.min(y + height, bottom) - Math.max(y, top));
  const positions = candidates.map(({ x, y }) => {
    const left = clamp(x, right - width);
    const top = clamp(y, bottom - height);
    const inkOverlap = overlap(left, top, leftOfInk, topOfInk, rightOfInk, bottomOfInk);
    const toolbarOverlap = toolbar ? overlap(left, top, toolbar.left, toolbar.top, toolbar.right, toolbar.bottom) : 0;
    return { left, top, score: inkOverlap + toolbarOverlap, distance: Math.abs(x - left) + Math.abs(y - top) };
  });
  const [position] = positions.sort((a, b) => a.score - b.score || a.distance - b.distance);
  editor.style.left = `${position.left}px`;
  editor.style.top = `${position.top}px`;
}

export function CommentEditor({ comment, container, anchor, loadHistory, preview, finish }: Props) {
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(comment.note);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<string[] | null>(null);

  function change(text: string) {
    setValue(text);
    preview(text);
  }

  const reposition = useCallback(() => {
    const bounds = anchor();
    if (form.current && bounds) place(form.current, bounds, container);
  }, [anchor, container]);

  useLayoutEffect(reposition);
  useLayoutEffect(() => {
    if (!form.current) return;
    field.current?.focus({ preventScroll: true });
    const controller = new AbortController();
    let frame = 0;
    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        reposition();
      });
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(form.current);
    observer.observe(document.documentElement);
    window.addEventListener('scroll', schedule, { passive: true, signal: controller.signal });
    window.addEventListener('resize', schedule, { signal: controller.signal });
    return () => {
      controller.abort();
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [reposition]);

  useEffect(() => {
    if (!historyOpen) return;
    let current = true;
    void loadHistory().then(entries => { if (current) setHistory(entries); });
    return () => { current = false; };
  }, [historyOpen, loadHistory]);

  return <form ref={form} className="editor" onSubmit={event => { event.preventDefault(); finish(value); }}>
    <div className="editor-heading">
      <label htmlFor="annotoai-comment">{comment.type === 'text' ? t('editorComment') : t('editorCommentOptional')}</label>
      <Button type="button" size="sm" variant="ghost" aria-expanded={historyOpen}
        aria-controls={historyOpen ? 'annotoai-comment-history' : undefined} onClick={() => {
          setHistory(null);
          setHistoryOpen(!historyOpen);
        }}>{t('commentHistory')}</Button>
    </div>
    <Textarea ref={field} id="annotoai-comment" value={value} required={comment.type === 'text'} rows={3}
      autoComplete="off" maxLength={commentMaxLength} onChange={event => change(event.currentTarget.value)} />
    {historyOpen && <div id="annotoai-comment-history" className="editor-history" role="group" aria-label={t('commentHistory')}>
      {history?.length ? history.map(text => <Button type="button" key={text} size="sm" variant="ghost" onClick={() => {
        change(text);
        setHistoryOpen(false);
        field.current?.focus({ preventScroll: true });
      }}>{text}</Button>) : <p role="status">{history ? t('noCommentHistory') : t('loadingCommentHistory')}</p>}
    </div>}
    <div className="editor-actions">
      <Button type="button" size="sm" variant="outline" onClick={() => finish(null)}>{t('cancel')}</Button>
      <Button type="submit" size="sm">{t('confirm')}</Button>
    </div>
  </form>;
}
