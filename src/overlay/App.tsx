import { t } from '../shared/i18n';
import { Button, Separator, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@magpie-ui/react';
import { ArrowUpRight, ChevronLeft, GripVertical, List, Pointer, Redo2, Ruler, Settings2, Square, Type, Undo2, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ComponentProps, type PointerEvent } from 'react';

import logoLight from '../../assets/icons/light/idle.svg?inline';
import type { Annotation, Comment, Point, Rect } from '../shared/annotations';
import { Sidebar, type SidebarProps } from './Sidebar';
import { SidebarFrame } from './SidebarFrame';
import { SettingsPanel } from './SettingsPanel';
import { CommentEditor } from './CommentEditor';
import type { Tool } from '../shared/tools';
import type { Settings, ToolbarPosition } from '../shared/settings';

function NumberIcon() {
  return <span className="number-tool" aria-hidden="true">1</span>;
}

const tools = [
  { id: 'click', label: t('clickTool'), icon: Pointer, tip: t('clickTip') },
  { id: 'rect', label: t('rectTool'), icon: Square, tip: t('rectTip') },
  { id: 'arrow', label: t('arrowTool'), icon: ArrowUpRight, tip: t('arrowTip') },
  { id: 'callout', label: t('calloutTool'), icon: NumberIcon, tip: t('calloutTip') },
  { id: 'text', label: t('textTool'), icon: Type, tip: t('textTip') },
  { id: 'pair', label: t('pairTool'), icon: Ruler, tip: t('pairTip') },
] satisfies { id: Tool; label: string; icon: typeof Pointer | typeof NumberIcon; tip: string }[];

type Props = {
  tool: Tool;
  choose: (tool: Tool) => void;
  editing: Comment | null;
  commentAnchor: () => Rect | undefined;
  loadCommentHistory: () => Promise<string[]>;
  previewNote: (value: string) => void;
  finishNote: (value: string | null) => void;
  exit: () => void;
  busy: boolean;
  status: string;
  sidebar: SidebarProps;
  settings: Settings;
  updateSettings: (change: Partial<Settings>) => void;
  settingsOpen: boolean;
  toggleSettings: () => void;
  tooltipContainer: HTMLElement;
  items: Annotation[];
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
};

type FloatingPosition = Extract<ToolbarPosition, { kind: 'floating' }>;
const dockInset = 16;
const dockSteps = new Map<string, Point>([
  ['ArrowLeft', { x: -24, y: 0 }], ['ArrowRight', { x: 24, y: 0 }],
  ['ArrowUp', { x: 0, y: -24 }], ['ArrowDown', { x: 0, y: 24 }],
]);

function floatingAt(bounds: DOMRect, left: number, top: number): FloatingPosition {
  const root = document.documentElement;
  const fraction = (start: number, available: number) => Math.max(0, Math.min(1, (start - dockInset) / Math.max(1, available)));
  return {
    kind: 'floating',
    x: fraction(left, root.clientWidth - 2 * dockInset - bounds.width),
    y: fraction(top, root.clientHeight - 2 * dockInset - bounds.height),
  };
}

type TipPlacement = { container: HTMLElement; side: 'top' | 'bottom' };
type ToolbarButtonProps = Extract<ComponentProps<typeof Button>, { asChild?: false }> & { tip: string; placement: TipPlacement };

function ToolbarButton({ tip, placement, ...buttonProps }: ToolbarButtonProps) {
  const button = <Button {...buttonProps} />;
  return <Tooltip>
    <TooltipTrigger asChild>
      {buttonProps.disabled ? <span className="disabled-tool">{button}</span> : button}
    </TooltipTrigger>
    <TooltipContent {...placement} className="toolbar-tip" collisionPadding={12}>{tip}</TooltipContent>
  </Tooltip>;
}

export function App(props: Props) {
  const { tool, choose, editing, finishNote, exit, busy, status, sidebar, settings, updateSettings, settingsOpen, toggleSettings } = props;
  const total = sidebar.drafts.reduce((count, draft) => count + draft.items.length, 0);
  const annotationCount = t('annotationList', props.items.length, total);
  const dock = useRef<HTMLDivElement>(null);
  const grab = useRef<{ pointerId: number; origin: Point; bounds: DOMRect } | null>(null);
  const [toolsOpen, setToolsOpen] = useState(true);
  const focusToolbar = useRef(false);
  useLayoutEffect(() => {
    if (focusToolbar.current) {
      focusToolbar.current = false;
      dock.current?.querySelector<HTMLButtonElement>(toolsOpen ? '.toolbar-collapse' : '.toolbar-tab')?.focus({ preventScroll: true });
    }
  }, [toolsOpen]);

  useLayoutEffect(() => {
    const element = dock.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      props.tooltipContainer.style.setProperty('--dock-height', `${element.offsetHeight}px`);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [props.tooltipContainer]);

  function toggleToolbar() {
    focusToolbar.current = true;
    setToolsOpen(!toolsOpen);
  }
  const [dragPosition, setDragPosition] = useState<FloatingPosition | null>(null);
  const position = dragPosition ?? settings.toolbarPosition;
  const opensAbove = position.kind === 'floating' ? position.y >= 0.5 : position.kind === 'bottom';
  const tipPlacement: TipPlacement = { container: props.tooltipContainer, side: opensAbove ? 'top' : 'bottom' };
  const floatingStyle = position.kind === 'floating' ? {
    left: `calc(${dockInset}px + (100% - ${2 * dockInset}px) * ${position.x})`,
    top: `calc(${dockInset}px + (100% - ${2 * dockInset}px) * ${position.y})`,
    transform: `translate(${-100 * position.x}%, ${-100 * position.y}%)`,
  } : undefined;

  function dragTo(event: PointerEvent) {
    const start = grab.current;
    if (!start || start.pointerId !== event.pointerId) return null;
    const dx = event.clientX - start.origin.x;
    const dy = event.clientY - start.origin.y;
    if (Math.hypot(dx, dy) < 3) return null;
    return floatingAt(start.bounds, start.bounds.left + dx, start.bounds.top + dy);
  }

  return <>
  <div ref={dock} className="dock" data-position={position.kind} data-panels={opensAbove ? 'above' : 'below'} style={floatingStyle}>
    {!toolsOpen && <button type="button" className="toolbar-tab" aria-label={t('showToolbar')} onClick={toggleToolbar}>
      <img src={logoLight} width={24} height={24} alt="" />AnnoToAI
    </button>}
    <TooltipProvider delayDuration={350} disableHoverableContent>
      <div className="toolbar" role="toolbar" aria-label={t('toolbar')} hidden={!toolsOpen}>
        <ToolbarButton placement={tipPlacement} className="toolbar-collapse" variant="ghost" size="icon" aria-label={t('hideToolbar')}
          tip={t('hideToolbar')} onClick={toggleToolbar}><ChevronLeft size={16} /></ToolbarButton>
        <ToolbarButton placement={tipPlacement} className="dock-grip" variant="ghost" size="icon" aria-label={t('moveToolbar')} tip={t('moveToolbarTip')}
          onPointerDown={event => {
            if (!dock.current || event.button !== 0 || !event.isPrimary) return;
            grab.current = { pointerId: event.pointerId, origin: { x: event.clientX, y: event.clientY }, bounds: dock.current.getBoundingClientRect() };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => { if (grab.current?.pointerId === event.pointerId) setDragPosition(dragTo(event)); }}
          onPointerUp={event => {
            const next = dragTo(event);
            if (next) updateSettings({ toolbarPosition: next });
          }}
          onLostPointerCapture={() => { grab.current = null; setDragPosition(null); }}
          onKeyDown={event => {
            const step = dockSteps.get(event.key);
            if (!step || !dock.current) return;
            event.preventDefault();
            const bounds = dock.current.getBoundingClientRect();
            updateSettings({ toolbarPosition: floatingAt(bounds, bounds.left + step.x, bounds.top + step.y) });
          }}><GripVertical size={16} /></ToolbarButton>
        {tools.map(({ id, label, icon: Icon, tip }) =>
          <ToolbarButton placement={tipPlacement} key={id} variant="ghost" size="icon" aria-label={label} tip={tip} aria-pressed={tool === id}
            onClick={() => choose(id)}><Icon size={18} /></ToolbarButton>)}
        <ToolbarButton placement={tipPlacement} size="icon" variant="ghost" aria-label={t('undo')} tip={t('undoTip')} disabled={busy || !props.canUndo} onClick={props.undo}><Undo2 size={16} /></ToolbarButton>
        <ToolbarButton placement={tipPlacement} size="icon" variant="ghost" aria-label={t('redo')} tip={t('redoTip')} disabled={busy || !props.canRedo} onClick={props.redo}><Redo2 size={16} /></ToolbarButton>
        <Separator decorative orientation="vertical" />
        <ToolbarButton placement={tipPlacement} className="annotation-count" variant="secondary" size="icon" aria-label={annotationCount}
          tip={annotationCount} aria-expanded={sidebar.open && !settingsOpen} onClick={sidebar.toggle}>
          <List size={16} /><span className="annotation-count-value" aria-hidden="true">{props.items.length}<span className="annotation-count-divider">｜</span><span className="annotation-count-total">{total}</span></span>
        </ToolbarButton>
        <Separator decorative orientation="vertical" />
        <div className="toolbar-end">
          <ToolbarButton placement={tipPlacement} className="settings-toggle" variant="ghost" size="icon" aria-label={t('settings')}
            tip={settingsOpen ? t('closeSettings') : t('settingsTip')} aria-expanded={settingsOpen} onClick={toggleSettings}><Settings2 size={18} /></ToolbarButton>
          <ToolbarButton placement={tipPlacement} variant="ghost" size="icon" aria-label={t('exit')} tip={t('exitTip')} onClick={exit}><X size={18} /></ToolbarButton>
        </div>
      </div>
    </TooltipProvider>
    <div className="dock-panels">
      {status && <div className="status" role="status">{status}</div>}
    </div>
  </div>
  <SidebarFrame hidden={!sidebar.open && !settingsOpen} settingsOpen={settingsOpen}
    layout={settings.sidebarLayout} save={sidebarLayout => updateSettings({ sidebarLayout })}>
    <Sidebar {...sidebar} open={sidebar.open && !settingsOpen} busy={busy} />
    {settingsOpen && <SettingsPanel settings={settings} updateSettings={updateSettings}
      close={() => {
        toggleSettings();
        dock.current?.querySelector<HTMLButtonElement>(toolsOpen ? '.settings-toggle' : '.toolbar-tab')?.focus({ preventScroll: true });
      }} />}
  </SidebarFrame>
  {editing && <CommentEditor key={editing.id} comment={editing} anchor={props.commentAnchor} container={props.tooltipContainer}
    loadHistory={props.loadCommentHistory} preview={props.previewNote} finish={finishNote} />}
  </>;
}
