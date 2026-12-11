import { useLayoutEffect, useRef, useState } from 'react';
import {
  Badge, Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Checkbox,
  Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet, Input,
} from '@magpie-ui/react';
import { X } from 'lucide-react';
import { homepage_url as repository, version } from '../../manifest.json';
import logoLight from '../../assets/icons/light/idle.svg?inline';
import logoDark from '../../assets/icons/dark/idle.svg?inline';
import githubIcon from '../../assets/about/github.svg?inline';
import issueIcon from '../../assets/about/issue.svg?inline';
import { actionOptions, actionTarget, type AfterCopy } from '../shared/after-copy';
import { t } from '../shared/i18n';
import { send } from '../shared/messages';
import type { Settings } from '../shared/settings';
import { isDefaultTool } from '../shared/tools';

type Props = {
  settings: Settings;
  updateSettings: (change: Partial<Settings>) => void;
  close: () => void;
};

function SettingSelect({ id, value, options, onChange }: {
  id: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(value);
  const keys = Object.keys(options);
  const listId = `${id}-options`;

  function show(trigger: HTMLButtonElement) {
    const popup = list.current;
    if (!popup) return;
    const bounds = trigger.getBoundingClientRect();
    const below = innerHeight - bounds.bottom - 14;
    const above = bounds.top - 14;
    popup.style.left = `${bounds.left}px`;
    popup.style.width = `${bounds.width}px`;
    popup.style.top = `${bounds.bottom + 6}px`;
    popup.style.bottom = 'auto';
    popup.style.maxHeight = `${Math.max(below, above)}px`;
    setActive(value);
    popup.showPopover();
    if (popup.offsetHeight > below && above > below) {
      popup.style.top = 'auto';
      popup.style.bottom = `${innerHeight - bounds.top + 6}px`;
    }
    setOpen(true);
  }

  function hide() {
    list.current?.hidePopover();
    setOpen(false);
  }

  useLayoutEffect(() => {
    if (!open) return;
    const body = list.current?.closest('.settings-body');
    const scrollTop = body?.scrollTop;
    const dismissOnScroll = () => {
      if (body?.scrollTop !== scrollTop) hide();
    };
    body?.addEventListener('scroll', dismissOnScroll);
    window.addEventListener('resize', hide);
    return () => {
      body?.removeEventListener('scroll', dismissOnScroll);
      window.removeEventListener('resize', hide);
    };
  }, [open]);

  function choose(key: string) {
    hide();
    if (key !== value) onChange(key);
  }

  return <>
    <button type="button" className="mp-select-trigger" id={id} role="combobox" aria-labelledby={`${id}-label`}
      aria-expanded={open} aria-controls={listId} aria-activedescendant={open ? `${listId}-${active}` : undefined}
      onClick={event => { if (open) hide(); else show(event.currentTarget); }}
      onBlur={hide}
      onKeyDown={event => {
        const { key } = event;
        if (key === 'Escape' && open) {
          hide();
          event.preventDefault();
        } else if ((key === 'Enter' || key === ' ') && open) {
          event.preventDefault();
          choose(active);
        } else if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
          event.preventDefault();
          if (!open) show(event.currentTarget);
          const index = keys.indexOf(open ? active : value);
          const next = key === 'Home' ? 0 : key === 'End' ? keys.length - 1
            : Math.max(0, Math.min(keys.length - 1, index + (key === 'ArrowDown' ? 1 : -1)));
          setActive(keys[next]);
          list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
        }
      }}><span>{options[value]}</span><span className="mp-chevron" aria-hidden="true" /></button>
    <div ref={list} id={listId} className="mp-popover mp-select-content settings-select-list" popover="auto"
      role="listbox" aria-labelledby={`${id}-label`} onToggle={event => setOpen(event.newState === 'open')}>
      {Object.entries(options).map(([key, label]) => <div key={key} id={`${listId}-${key}`} className="mp-select-item"
        role="option" aria-selected={key === value} data-highlighted={active === key ? '' : undefined}
        onPointerMove={() => setActive(key)} onMouseDown={event => event.preventDefault()} onClick={() => choose(key)}>
        {label}{key === value && <span className="mp-check" aria-hidden="true" />}
      </div>)}
    </div>
  </>;
}

export function SettingsPanel({ settings, updateSettings, close }: Props) {
  const { afterCopy, toolbarPosition } = settings;
  const invalidTarget = afterCopy.action !== 'none' && !!afterCopy.target && !actionTarget(afterCopy);
  const [historyClear, setHistoryClear] = useState<'pending' | 'success' | 'error'>();

  async function clearCommentHistory() {
    setHistoryClear('pending');
    try {
      await send({ type: 'clear-comment-history' });
      setHistoryClear('success');
    } catch {
      setHistoryClear('error');
    }
  }

  function setAction(action: string) {
    const next: AfterCopy = action === 'tab' || action === 'scheme' || action === 'shortcuts'
      ? { action, target: '' } : { action: 'none' };
    updateSettings({ afterCopy: next });
  }

  return <aside className="settings-sidebar" aria-label={t('settings')}>
    <header className="sidebar-header">
      <h2>{t('settings')}</h2>
      <Button size="icon" variant="ghost" aria-label={t('closeSettings')} onClick={close}><X size={17} /></Button>
    </header>
    <div className="settings-body">
      <Card className="settings-about">
        <CardHeader>
          <picture>
            <source media="(prefers-color-scheme: dark)" srcSet={logoDark} />
            <img src={logoLight} width={30} height={30} alt="" />
          </picture>
          <div>
            <div className="about-identity">
              <CardTitle>{t('about')}</CardTitle>
              <Badge variant="outline" className="about-version">v{version}</Badge>
            </div>
            <p className="about-slogan">{t('aboutTagline')}</p>
          </div>
        </CardHeader>
        <CardContent>
          <CardDescription>{t('aboutSummary')}</CardDescription>
        </CardContent>
        <CardFooter className="about-links">
          <Button asChild size="icon" variant="outline">
            <a href={repository} target="_blank" rel="noopener noreferrer" aria-label={t('github')} title={t('github')}><img src={githubIcon} width={16} height={16} alt="" /></a>
          </Button>
          <Button asChild size="icon" variant="outline">
            <a href={`${repository}/issues`} target="_blank" rel="noopener noreferrer" aria-label={t('reportIssue')} title={t('reportIssue')}><img src={issueIcon} width={16} height={16} alt="" /></a>
          </Button>
        </CardFooter>
      </Card>
      <FieldSet className="settings-options">
        <FieldLegend>{t('appearanceSettings')}</FieldLegend>
        <Field>
          <FieldLabel id="toolbar-position-label" htmlFor="toolbar-position">{t('position')}</FieldLabel>
          <SettingSelect id="toolbar-position" value={toolbarPosition.kind}
            options={{ bottom: t('bottom'), top: t('top'), floating: t('floating') }} onChange={kind => {
            if (kind === 'top' || kind === 'bottom') updateSettings({ toolbarPosition: { kind } });
            if (kind === 'floating') updateSettings({ toolbarPosition: { kind, x: 0.5, y: toolbarPosition.kind === 'bottom' ? 1 : 0 } });
          }} />
        </Field>
        <Field>
          <FieldLabel id="default-tool-label" htmlFor="default-tool">{t('defaultTool')}</FieldLabel>
          <SettingSelect id="default-tool" value={settings.defaultTool}
            options={{ callout: t('calloutTool'), click: t('clickTool'), text: t('textTool') }} onChange={value => {
            if (isDefaultTool(value)) updateSettings({ defaultTool: value });
          }} />
        </Field>
        <Field className="settings-color-field" orientation="horizontal">
          <FieldLabel htmlFor="annotation-color">{t('annotationColor')}</FieldLabel>
          <Input className="settings-color" id="annotation-color" type="color" value={settings.annotationColor}
            onChange={event => updateSettings({ annotationColor: event.target.value })} />
        </Field>
      </FieldSet>
      <FieldSet className="settings-options">
        <FieldLegend>{t('exportSettings')}</FieldLegend>
        <Field>
          <FieldLabel id="export-format-label" htmlFor="export-format">{t('saveFormat')}</FieldLabel>
          <SettingSelect id="export-format" value={settings.format}
            options={{ files: t('looseFiles'), zip: 'ZIP' }} onChange={format => {
            if (format === 'files' || format === 'zip') updateSettings({ format });
          }} />
        </Field>
        <Field orientation="horizontal">
          <Checkbox id="copy-path-setting" checked={settings.copyPath}
            onCheckedChange={checked => updateSettings({ copyPath: checked === true })} />
          <FieldLabel htmlFor="copy-path-setting">{t('copyPathSetting')}</FieldLabel>
        </Field>
        <Field>
          <FieldLabel id="after-copy-label" htmlFor="after-copy">{t('afterCopy')}</FieldLabel>
          <SettingSelect id="after-copy" value={afterCopy.action}
            options={actionOptions} onChange={setAction} />
        </Field>
        {afterCopy.action !== 'none' && <Field invalid={invalidTarget}>
          <FieldLabel htmlFor="action-target">
            {afterCopy.action === 'tab' ? t('tabTarget') : afterCopy.action === 'scheme' ? t('schemeTarget') : t('shortcutTarget')}
          </FieldLabel>
          <Input id="action-target" type="text" value={afterCopy.target} aria-invalid={invalidTarget}
            aria-describedby={invalidTarget ? 'action-target-error' : undefined}
            onChange={event => updateSettings({ afterCopy: { action: afterCopy.action, target: event.target.value } })} />
          {invalidTarget && <FieldError id="action-target-error">{t('invalidTarget')}</FieldError>}
        </Field>}
      </FieldSet>
      <FieldSet className="settings-actions">
        <FieldLegend>{t('maintenanceSettings')}</FieldLegend>
        <Button size="sm" variant="outline"
          onClick={() => updateSettings({ sidebarLayout: null })}>{t('resetSidebarLayout')}</Button>
        <Button type="button" size="sm" variant="outline" disabled={historyClear === 'pending'}
          onClick={clearCommentHistory}>{t('clearCommentHistory')}</Button>
        {historyClear === 'success' && <FieldDescription role="status">{t('commentHistoryCleared')}</FieldDescription>}
        {historyClear === 'error' && <FieldError role="alert">{t('clearCommentHistoryError')}</FieldError>}
      </FieldSet>
    </div>
  </aside>;
}
