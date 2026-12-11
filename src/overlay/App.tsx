import { t } from '../shared/i18n';
import { Button, Separator, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@magpie-ui/react';
import { ArrowUpRight, GripVertical, List, Pointer, Redo2, Ruler, Settings as SettingsIcon, Square, Type, Undo2, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ComponentProps, type PointerEvent } from 'react';

import logoLight from '../../assets/icons/light/idle.svg?inline';
import logoDark from '../../assets/icons/dark/idle.svg?inline';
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
type DockBounds = { expanded: DOMRect; compact?: DOMRect };
type DockPlacement = { position: FloatingPosition; compact?: { x: number; width: number } };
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
  const brand = useRef<HTMLDivElement>(null);
  const grab = useRef<{ pointerId: number; origin: Point; bounds: DockBounds } | null>(null);
  const [toolsOpen, setToolsOpen] = useState(true);
  useLayoutEffect(() => {
    const element = dock.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      props.tooltipContainer.style.setProperty('--dock-height', `${element.offsetHeight}px`);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [props.tooltipContainer]);

  const [dragPlacement, setDragPlacement] = useState<DockPlacement>();
  const [savedPlacement, setSavedPlacement] = useState<DockPlacement>();
  const position = dragPlacement?.position ?? settings.toolbarPosition;
  const lastPlacement = dragPlacement ?? savedPlacement;
  const compact = !toolsOpen && position.kind === 'floating' && position.x === lastPlacement?.position.x && position.y === lastPlacement.position.y
    ? lastPlacement?.compact : undefined;
  const opensAbove = position.kind === 'floating' ? position.y >= 0.5 : position.kind === 'bottom';
  const tipPlacement: TipPlacement = { container: props.tooltipContainer, side: opensAbove ? 'top' : 'bottom' };
  const floatingStyle = position.kind === 'floating' ? {
    left: compact
      ? `calc(${dockInset}px + (100% - ${2 * dockInset + compact.width}px) * ${compact.x})`
      : `calc(${dockInset}px + (100% - ${2 * dockInset}px) * ${position.x})`,
    top: `calc(${dockInset}px + (100% - ${2 * dockInset}px) * ${position.y})`,
    transform: `translate(${compact ? 0 : -100 * position.x}%, ${-100 * position.y}%)`,
  } : undefined;

  function dockBounds(): DockBounds | undefined {
    if (!dock.current) return;
    return { expanded: dock.current.getBoundingClientRect(), compact: toolsOpen ? undefined : brand.current?.getBoundingClientRect() };
  }

  function moveDock(bounds: DockBounds, dx: number, dy: number): DockPlacement {
    const visible = bounds.compact ?? bounds.expanded;
    const left = visible.left + dx;
    const top = visible.top + dy;
    return {
      position: floatingAt(bounds.expanded, left, top),
      compact: bounds.compact ? { x: floatingAt(visible, left, top).x, width: visible.width } : undefined,
    };
  }

  function savePlacement(next: DockPlacement) {
    setSavedPlacement(next.compact ? next : undefined);
    updateSettings({ toolbarPosition: next.position });
  }

  function dragTo(event: PointerEvent) {
    const start = grab.current;
    if (!start || start.pointerId !== event.pointerId) return null;
    const dx = event.clientX - start.origin.x;
    const dy = event.clientY - start.origin.y;
    if (Math.hypot(dx, dy) < 3) return null;
    return moveDock(start.bounds, dx, dy);
  }

  const grip = (
    <ToolbarButton placement={tipPlacement} className="dock-grip" variant="ghost" size="icon" aria-label={t('moveToolbar')} tip={t('moveToolbarTip')}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        const bounds = dockBounds();
        if (!bounds) return;
        grab.current = { pointerId: event.pointerId, origin: { x: event.clientX, y: event.clientY }, bounds };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => { if (grab.current?.pointerId === event.pointerId) setDragPlacement(dragTo(event) ?? undefined); }}
      onPointerUp={event => {
        const next = dragTo(event);
        if (next) savePlacement(next);
      }}
      onLostPointerCapture={() => { grab.current = null; setDragPlacement(undefined); }}
      onKeyDown={event => {
        const step = dockSteps.get(event.key);
        const bounds = step && dockBounds();
        if (!step || !bounds) return;
        event.preventDefault();
        savePlacement(moveDock(bounds, step.x, step.y));
      }}><GripVertical size={12} /></ToolbarButton>
  );
  const toggleLabel = t(toolsOpen ? 'hideToolbar' : 'showToolbar');

  return <>
  <div ref={dock} className="dock" data-position={position.kind} data-panels={opensAbove ? 'above' : 'below'} style={floatingStyle}>
    <TooltipProvider delayDuration={350} disableHoverableContent>
      <div className="toolbar" role={toolsOpen ? 'toolbar' : undefined} aria-label={toolsOpen ? t('toolbar') : undefined}
        data-expanded={toolsOpen}>
        <div ref={brand} className="toolbar-brand">
          {grip}
          <ToolbarButton placement={tipPlacement} className="toolbar-toggle" variant="ghost" size="icon"
            aria-label={toggleLabel} aria-expanded={toolsOpen} tip={toggleLabel}
            onClick={() => {
              setSavedPlacement(undefined);
              setToolsOpen(open => !open);
            }}>
            <picture>
              <source media={toolsOpen ? '(prefers-color-scheme: dark)' : '(prefers-color-scheme: light)'} srcSet={logoDark} />
              <img src={logoLight} width={24} height={24} alt="" />
            </picture>
            {!toolsOpen && <span>AnnoToAI</span>}
          </ToolbarButton>
        </div>
        <div className="toolbar-tools" inert={!toolsOpen}>
          {tools.map(({ id, label, icon: Icon, tip }) =>
            <div className="toolbar-tool" key={id}>
              <ToolbarButton placement={tipPlacement} variant="ghost" size="icon" aria-label={label} tip={tip} aria-pressed={tool === id}
                onClick={() => choose(id)}><Icon size={18} /></ToolbarButton>
              {id === 'click' && <Separator decorative orientation="vertical" />}
            </div>)}
          <Separator decorative orientation="vertical" />
          <ToolbarButton placement={tipPlacement} size="icon" variant="ghost" aria-label={t('undo')} tip={t('undoTip')} disabled={busy || !props.canUndo} onClick={props.undo}><Undo2 size={16} /></ToolbarButton>
          <ToolbarButton placement={tipPlacement} size="icon" variant="ghost" aria-label={t('redo')} tip={t('redoTip')} disabled={busy || !props.canRedo} onClick={props.redo}><Redo2 size={16} /></ToolbarButton>
          <ToolbarButton placement={tipPlacement} className="annotation-count" variant="secondary" size="icon" aria-label={annotationCount}
            tip={annotationCount} aria-expanded={sidebar.open && !settingsOpen} onClick={sidebar.toggle}>
            <List size={16} /><span className="annotation-count-value" aria-hidden="true">{props.items.length}<span className="annotation-count-divider">｜</span><span className="annotation-count-total">{total}</span></span>
          </ToolbarButton>
          <Separator decorative orientation="vertical" />
          <div className="toolbar-end">
            <ToolbarButton placement={tipPlacement} className="settings-toggle" variant="ghost" size="icon" aria-label={t('settings')}
              tip={settingsOpen ? t('closeSettings') : t('settingsTip')} aria-expanded={settingsOpen} onClick={toggleSettings}><SettingsIcon size={18} /></ToolbarButton>
            <ToolbarButton placement={tipPlacement} variant="ghost" size="icon" aria-label={t('exit')} tip={t('exitTip')} onClick={exit}><X size={18} /></ToolbarButton>
          </div>
        </div>
        <div className="toolbar-trailing" inert={!toolsOpen}>{grip}</div>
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
        dock.current?.querySelector<HTMLButtonElement>(toolsOpen ? '.settings-toggle' : '.toolbar-toggle')?.focus({ preventScroll: true });
      }} />}
  </SidebarFrame>
  {editing && <CommentEditor key={editing.id} comment={editing} anchor={props.commentAnchor} container={props.tooltipContainer}
    loadHistory={props.loadCommentHistory} preview={props.previewNote} finish={finishNote} />}
  </>;
}
