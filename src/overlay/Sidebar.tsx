import { Button, Checkbox } from '@magpie-ui/react';
import { ChevronRight, Ellipsis, ExternalLink, Pencil, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { isComment, numbered, type Annotation, type Comment } from '../shared/annotations';
import type { Draft, DraftDeletion } from '../shared/drafts';
import { t } from '../shared/i18n';

const itemNames = { rect: t('rectTool'), arrow: t('arrowTool'), callout: t('calloutTool'), text: t('textTool'), pair: t('pairTool') };

export type SidebarProps = {
  open: boolean;
  editing: boolean;
  toggle: () => void;
  drafts: Draft[];
  route: string;
  title: string;
  selected: ReadonlySet<string>;
  setSelected: (url: string, checked: boolean) => void;
  setAllSelected: (checked: boolean) => void;
  activeId?: string;
  reveal?: { id: string };
  locate: (item: Annotation) => void;
  edit: (item: Comment) => void;
  remove: (id: string) => void;
  clear: (pages: DraftDeletion[], singlePage: boolean) => void;
  openPage: (url: string) => void;
  copy: () => void;
  save: () => void;
  status: string;
  copyPath?: () => void;
};

export function Sidebar(props: SidebarProps & { busy: boolean }) {
  const { drafts, route, title, selected, busy } = props;
  const [expanded, setExpanded] = useState(new Map<string, boolean>());
  const [handledReveal, setHandledReveal] = useState<typeof props.reveal>();
  const scrolling = useRef<HTMLDivElement>(null);
  const activeRow = useRef<HTMLDivElement>(null);
  const revealing = props.open && !!props.reveal && props.reveal !== handledReveal;
  useLayoutEffect(() => {
    if (!revealing) return;
    const list = scrolling.current;
    const row = activeRow.current;
    if (list && row) {
      const viewport = list.getBoundingClientRect();
      const bounds = row.getBoundingClientRect();
      if (bounds.top < viewport.top || bounds.height > viewport.height) list.scrollTop += bounds.top - viewport.top;
      else if (bounds.bottom > viewport.bottom) list.scrollTop += bounds.bottom - viewport.bottom;
    }
    setExpanded(previous => new Map(previous).set(route, true));
    setHandledReveal(props.reveal);
  }, [revealing, route, props.reveal]);
  const [menu, setMenu] = useState<string>();
  const [confirmation, setConfirmation] = useState<{ pages: DraftDeletion[]; label: string; prompt: string; url?: string }>();
  const selectedPages = drafts.filter(page => selected.has(page.url));
  const selectedCount = selectedPages.length;
  const allSelected = selectedCount > 0 && selectedCount === drafts.length;
  const deleteLabel = t(allSelected ? 'clearAllAnnotations' : 'deleteSelectedAnnotations');
  const pages = drafts.some(page => page.url === route) ? drafts : [{ url: route, title, items: [] }, ...drafts];

  function confirm(pages: Draft[], page?: Draft) {
    const count = pages.reduce((total, draft) => total + draft.items.length, 0);
    setConfirmation({
      pages: pages.map(draft => ({ url: draft.url, ids: draft.items.map(item => item.id) })),
      label: page ? t('clearPage') : deleteLabel,
      prompt: page ? t('confirmClearPage', page.title || page.url, count) : t('confirmDeleteSelected', pages.length, count),
      url: page?.url,
    });
  }

  const confirmUI = confirmation && <div className="sidebar-confirm" role="group" aria-label={confirmation.label}>
    <p>{confirmation.prompt}</p>
    <div className="sidebar-page-actions">
      <Button size="sm" variant="outline" onClick={() => setConfirmation(undefined)}>{t('cancel')}</Button>
      <Button size="sm" disabled={busy || props.editing} onClick={() => {
        props.clear(confirmation.pages, confirmation.url !== undefined);
        setConfirmation(undefined);
      }}>{t('confirmClear')}</Button>
    </div>
  </div>;

  function togglePage(url: string, visible: boolean) {
    setExpanded(previous => new Map(previous).set(url, !visible));
  }

  return <aside className="annotation-sidebar" aria-label={t('annotationSidebar')} hidden={!props.open}>
    <header className="sidebar-header">
      <h2>{t('annotationSidebar')}</h2>
      <Button size="icon" variant="ghost" aria-label={t('closeList')} onClick={props.toggle}><X size={17} /></Button>
    </header>
    <div ref={scrolling} className="sidebar-pages">
      {pages.map(page => {
        const { url, items } = page;
        const name = page.title || url;
        const current = url === route;
        const visible = (current && revealing) || (expanded.get(url) ?? current);
        const numbers = new Map(numbered(items).map(item => [item.id, item.n]));
        return <section className="sidebar-page" key={url} role="group" aria-label={name} data-current={current}>
          <div className="sidebar-page-header">
            {items.length > 0 && <Checkbox checked={selected.has(url)} disabled={busy}
              aria-label={t('selectPage', name)} onCheckedChange={value => props.setSelected(url, value === true)} />}
            <Button size="sm" variant="ghost" className="sidebar-page-toggle" aria-label={name} aria-expanded={visible}
              onClick={() => togglePage(url, visible)}>
              <ChevronRight size={15} aria-hidden="true" />
              <span title={url}>{name}</span>
            </Button>
            {current && <span className="sidebar-current">{t('currentPage')}</span>}
            <span className="sidebar-count" title={t('annotationCount', items.length)} aria-label={t('annotationCount', items.length)}>{items.length}</span>
            {'revision' in page && <Button size="icon" variant="ghost" aria-label={t('pageActions', name)} aria-expanded={menu === url}
              disabled={busy} onClick={() => setMenu(menu === url ? undefined : url)}><Ellipsis size={16} /></Button>}
          </div>
          {'revision' in page && menu === url && <div className="sidebar-page-actions">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { confirm([page], page); setMenu(undefined); }}>{t('clearPage')}</Button>
          </div>}
          {confirmation?.url === url && confirmUI}
          {visible && <div className="sidebar-page-body">
            {!items.length && <p className="sidebar-empty">{t('emptyPage')}</p>}
            {!current && <Button className="sidebar-open-page" size="sm" variant="ghost" disabled={busy} onClick={() => props.openPage(url)}>
              <ExternalLink size={14} aria-hidden="true" />{t('openPage')}
            </Button>}
            {items.map(item => {
              const n = numbers.get(item.id);
              const text = (isComment(item) && item.note) || itemNames[item.type];
              const label = <>{n != null && <span className="list-number">{n}</span>}<span>{text}</span></>;
              const active = current && item.id === props.activeId;
              return <div key={item.id} ref={active ? activeRow : undefined} className="annotation-row">
                {current ? <>
                  <Button size="sm" variant="ghost" className="annotation-locate" aria-label={text} aria-current={active || undefined} disabled={busy}
                    onClick={() => props.locate(item)}>{label}</Button>
                  {isComment(item) && <Button size="icon" variant="ghost" aria-label={t('editAnnotation', text)}
                    title={t('editAnnotation', text)} disabled={busy} onClick={() => props.edit(item)}><Pencil size={14} /></Button>}
                  <Button size="icon" variant="ghost" aria-label={t('deleteAnnotation', text)}
                    title={t('deleteTip')} disabled={busy} onClick={() => props.remove(item.id)}><X size={15} /></Button>
                </> : <div className="annotation-static">{label}</div>}
              </div>;
            })}
          </div>}
        </section>;
      })}
    </div>
    <footer className="sidebar-footer">
      <div className="sidebar-selection">
        <label className="sidebar-select-all">
          <Checkbox checked={allSelected ? true : selectedCount > 0 ? 'indeterminate' : false}
            disabled={busy || !drafts.length} onCheckedChange={() => props.setAllSelected(!allSelected)} />
          {t('selectAllPages')}
        </label>
        <span>{t('pagesSelected', selectedCount)}</span>
      </div>
      <div className="sidebar-export-actions">
        <Button size="sm" variant="outline" disabled={busy || props.editing || !selectedCount} onClick={props.copy}>{t('copyText')}</Button>
        <Button size="sm" disabled={busy || props.editing || !selectedCount} onClick={props.save}>{t('exportScreenshots')}</Button>
      </div>
      <Button size="sm" variant="outline" disabled={busy || props.editing || !selectedCount} onClick={() => confirm(selectedPages)}>{deleteLabel}</Button>
      {!confirmation?.url && confirmUI}
      {props.status && <div className="sidebar-status" role="status">{props.status}
        {props.copyPath && <Button size="sm" variant="outline" onClick={props.copyPath}>{t('copyPath')}</Button>}
      </div>}
    </footer>
  </aside>;
}
