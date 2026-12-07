import { t } from '../shared/i18n';
import { Button, Checkbox, Input, NativeSelect, RadioGroup, RadioGroupItem, Separator, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@magpie-ui/react';
import { ArrowUpRight, Copy, Files, GripVertical, Info, List, Pointer, Redo2, Ruler, Save, Settings2, Square, Type, Undo2, X } from 'lucide-react';
import { useRef, useState, type ComponentProps, type PointerEvent } from 'react';

import { homepage_url as repository, version } from '../../manifest.json';
import logoLight from '../../assets/icons/light/idle.svg?inline';
import logoDark from '../../assets/icons/dark/idle.svg?inline';
import githubIcon from '../../assets/about/github.svg?inline';
import issueIcon from '../../assets/about/issue.svg?inline';
import { numbered, type Annotation, type Comment, type Point } from '../shared/annotations';
import { actionOptions, actionTarget, type AfterCopy } from '../shared/after-copy';
import type { MissingShot } from '../shared/shots';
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
] as const;
export type Tool = typeof tools[number]['id'];
export type Panel = 'settings' | 'list' | 'about';

type Props = {
  tool: Tool;
  choose: (tool: Tool) => void;
  editing: Comment | null;
  previewNote: (value: string) => void;
  finishNote: (value: string | null) => void;
  exit: () => void;
  copy: () => void;
  copyAll: () => void;
  copyFallback: { label: string; run: () => void } | null;
  busy: boolean;
  status: string;
  save: () => void;
  saveAll: () => void;
  captureShot: () => void;
  shotState: string;
  missing: MissingShot[];
  settings: Settings;
  updateSettings: (change: Partial<Settings>) => void;
  panel: Panel | null;
  togglePanel: (name: Panel) => void;
  tooltipContainer: HTMLElement;
  items: Annotation[];
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  locate: (item: Annotation) => void;
  remove: (id: string) => void;
  clear: () => void;
};

const itemNames = { rect: t('rectTool'), arrow: t('arrowTool'), callout: t('calloutTool'), text: t('textTool'), pair: t('pairTool') };
const focusEditor = (input: HTMLInputElement | null) => { input?.focus({ preventScroll: true }); };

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

function AnnotationList({ items, clear, busy, locate, remove, shotState, captureShot, saveAll }:
  Pick<Props, 'items' | 'clear' | 'busy' | 'locate' | 'remove' | 'shotState' | 'captureShot' | 'saveAll'>) {
  const numbers = new Map(numbered(items).map(item => [item.id, item.n]));
  return <section className="panel" aria-label={t('annotationList')}>
    <div className="panel-heading"><strong>{t('pageAnnotations')}</strong>
      <Button size="sm" variant="outline" disabled={!items.length} onClick={clear}>{t('clearPage')}</Button>
    </div>
    {items.length === 0 && <p>{t('emptyPage')}</p>}
    {items.map(item => {
      const n = numbers.get(item.id);
      const text = ('note' in item && item.note) || itemNames[item.type];
      return <div key={item.id} className="annotation-row">
        <Button size="sm" variant="ghost" onClick={() => locate(item)}>{n && <span className="list-number">{n}</span>}{text}</Button>
        <Button size="icon" variant="ghost" aria-label={t('deleteAnnotation', text)} title={t('deleteTip')} onClick={() => remove(item.id)}><X size={15} /></Button>
      </div>;
    })}
    <div className="shot-controls">
      <span>{shotState}</span>
      <div>
        <Button size="sm" variant="outline" disabled={busy || !items.length} onClick={captureShot}>{t('capturePage')}</Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={saveAll}>{t('saveAll')}</Button>
      </div>
    </div>
  </section>;
}

export function App(props: Props) {
  const { tool, choose, editing, finishNote, exit, copy, busy, status, save, settings, updateSettings, panel, togglePanel } = props;
  const { afterCopy } = settings;
  const dock = useRef<HTMLDivElement>(null);
  const grab = useRef<{ pointerId: number; origin: Point; bounds: DOMRect } | null>(null);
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

  function setAction(action: string) {
    const next: AfterCopy = action === 'tab' || action === 'scheme' || action === 'shortcuts'
      ? { action, target: '' } : { action: 'none' };
    updateSettings({ afterCopy: next });
  }
  return <div ref={dock} className="dock" data-position={position.kind} data-panels={opensAbove ? 'above' : 'below'} style={floatingStyle}>
    <TooltipProvider delayDuration={350} disableHoverableContent>
      <div className="toolbar" role="toolbar" aria-label={t('toolbar')}>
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
        <ToolbarButton placement={tipPlacement} className="annotation-count" variant="secondary" size="icon" aria-label={t('annotationList')}
          tip={panel === 'list' ? t('closeList') : t('annotationListTip', props.items.length)} aria-expanded={panel === 'list'} onClick={() => togglePanel('list')}>
          <List size={16} /><span className="annotation-count-value">{props.items.length}</span>
        </ToolbarButton>
        <ToolbarButton placement={tipPlacement} variant="secondary" size="icon" aria-label={t('copyPage')} tip={t('copyPageTip')} disabled={busy} onClick={copy}>
          <Copy size={16} />
        </ToolbarButton>
        <ToolbarButton placement={tipPlacement} variant="secondary" size="icon" aria-label={t('copyAll')} tip={t('copyAllTip')} disabled={busy} onClick={props.copyAll}>
          <Files size={16} />
        </ToolbarButton>
        <ToolbarButton placement={tipPlacement} variant="secondary" size="icon" aria-label={t('save')} tip={t('saveTip')} disabled={busy} onClick={save}>
          <Save size={16} />
        </ToolbarButton>
        <Separator decorative orientation="vertical" />
        <div className="toolbar-end">
          <ToolbarButton placement={tipPlacement} className="settings-toggle" variant="ghost" size="icon" aria-label={t('settings')} tip={panel === 'settings' ? t('closeSettings') : t('settingsTip')} aria-expanded={panel === 'settings'} onClick={() => togglePanel('settings')}><Settings2 size={18} /></ToolbarButton>
          <ToolbarButton placement={tipPlacement} className="about-toggle" variant="ghost" size="icon" aria-label={t('about')}
            tip={panel === 'about' ? t('closeAbout') : t('about')} aria-expanded={panel === 'about'}
            aria-controls={panel === 'about' ? 'annotoai-about' : undefined} onClick={() => togglePanel('about')}><Info size={18} /></ToolbarButton>
          {panel === 'about' && <section id="annotoai-about" className="panel about-panel" aria-label={t('about')}>
            <header className="panel-heading">
              <div className="about-brand">
                <picture>
                  <source media="(prefers-color-scheme: dark)" srcSet={logoDark} />
                  <img src={logoLight} width={28} height={28} alt="" />
                </picture>
                <strong>AnnoToAI</strong>
              </div>
              <span className="about-version">v{version}</span>
            </header>
            <p className="about-slogan">{t('aboutTagline')}</p>
            <p className="about-summary">{t('aboutSummary')}</p>
            <div className="about-links">
              <a href={repository} target="_blank" rel="noopener noreferrer" aria-label={t('github')} title={t('github')}><img src={githubIcon} width={16} height={16} alt="" /></a>
              <a href={`${repository}/issues`} target="_blank" rel="noopener noreferrer" aria-label={t('reportIssue')} title={t('reportIssue')}><img src={issueIcon} width={16} height={16} alt="" /></a>
            </div>
          </section>}
          <ToolbarButton placement={tipPlacement} variant="ghost" size="icon" aria-label={t('exit')} tip={t('exitTip')} onClick={exit}><X size={18} /></ToolbarButton>
        </div>
      </div>
    </TooltipProvider>
    <div className="dock-panels">
      {status && <div className="status" role="status">{status}
        {props.copyFallback && <Button size="sm" variant="outline" onClick={props.copyFallback.run}>{props.copyFallback.label}</Button>}
      </div>}
      {editing && <form key={editing.id} className="editor" onSubmit={event => {
        event.preventDefault();
        const value = new FormData(event.currentTarget).get('note');
        finishNote(typeof value === 'string' ? value : '');
      }}>
        <label htmlFor="annotoai-note">{editing.type === 'text' ? t('editorText') : t('editorNote')}</label>
        <Input id="annotoai-note" name="note" defaultValue={editing.note} ref={focusEditor} required={editing.type === 'text'} maxLength={500}
          onChange={event => props.previewNote(event.currentTarget.value)} />
        <div className="editor-actions">
          <Button type="button" variant="outline" onClick={() => finishNote(null)}>{t('cancel')}</Button>
          <Button type="submit">{t('confirm')}</Button>
        </div>
      </form>}
      {!!props.missing.length && <section className="panel" aria-label={t('missingPages')}>
        <strong>{t('missingPages')}</strong>
        <ul className="missing-pages">{props.missing.map(({ url, title, state }) => <li key={url}>
          <a href={url}>{title}</a> · {state === 'missing' ? t('notCaptured') : t('draftUpdated')}
          <small>{url}</small>
        </li>)}</ul>
      </section>}
      {panel === 'list' && <AnnotationList items={props.items} clear={props.clear} busy={busy} locate={props.locate}
        remove={props.remove} shotState={props.shotState} captureShot={props.captureShot} saveAll={props.saveAll} />}
      {panel === 'settings' && <section className="panel" aria-label={t('settings')}>
        <label htmlFor="toolbar-position">{t('position')}</label>
        <NativeSelect id="toolbar-position" value={settings.toolbarPosition.kind} onChange={event => {
          const kind = event.target.value;
          if (kind === 'top' || kind === 'bottom') updateSettings({ toolbarPosition: { kind } });
          else updateSettings({ toolbarPosition: { kind: 'floating', x: 0.5, y: opensAbove ? 1 : 0 } });
        }}>
          <option value="bottom">{t('bottom')}</option>
          <option value="top">{t('top')}</option>
          <option value="floating">{t('floating')}</option>
        </NativeSelect>
        <strong className="settings-row">{t('saveFormat')}</strong>
        <RadioGroup value={settings.format} onValueChange={value => updateSettings({ format: value === 'zip' ? 'zip' : 'files' })}>
          <label><RadioGroupItem value="files" /> {t('looseFiles')}</label>
          <label><RadioGroupItem value="zip" /> ZIP</label>
        </RadioGroup>
        <label className="settings-row"><Checkbox checked={settings.copyPath}
          onCheckedChange={checked => updateSettings({ copyPath: checked === true })} /> {t('copyPathSetting')}</label>
        <label className="settings-row" htmlFor="after-copy">{t('afterCopy')}</label>
        <NativeSelect id="after-copy" value={afterCopy.action} onChange={event => setAction(event.target.value)}>
          {Object.entries(actionOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </NativeSelect>
        {afterCopy.action !== 'none' && <>
          <label className="settings-row" htmlFor="action-target">
            {afterCopy.action === 'tab' ? t('tabTarget') : afterCopy.action === 'scheme' ? t('schemeTarget') : t('shortcutTarget')}
          </label>
          <Input id="action-target" type="text" value={afterCopy.target}
            onChange={event => updateSettings({ afterCopy: { action: afterCopy.action, target: event.target.value } })} />
          {!actionTarget(afterCopy) && afterCopy.target && <p>{t('invalidTarget')}</p>}
        </>}
      </section>}
    </div>
  </div>;
}
