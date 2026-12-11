import { useState } from 'react';
import {
  Badge, Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Checkbox,
  Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet, Input, NativeSelect,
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
          <FieldLabel htmlFor="toolbar-position">{t('position')}</FieldLabel>
          <NativeSelect id="toolbar-position" value={toolbarPosition.kind} onChange={event => {
            const kind = event.target.value;
            if (kind === 'top' || kind === 'bottom') updateSettings({ toolbarPosition: { kind } });
            else updateSettings({ toolbarPosition: { kind: 'floating', x: 0.5, y: toolbarPosition.kind === 'bottom' ? 1 : 0 } });
          }}>
            <option value="bottom">{t('bottom')}</option>
            <option value="top">{t('top')}</option>
            <option value="floating">{t('floating')}</option>
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel htmlFor="default-tool">{t('defaultTool')}</FieldLabel>
          <NativeSelect id="default-tool" value={settings.defaultTool} onChange={event => {
            const value = event.target.value;
            if (isDefaultTool(value)) updateSettings({ defaultTool: value });
          }}>
            <option value="callout">{t('calloutTool')}</option>
            <option value="click">{t('clickTool')}</option>
            <option value="text">{t('textTool')}</option>
          </NativeSelect>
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
          <FieldLabel htmlFor="export-format">{t('saveFormat')}</FieldLabel>
          <NativeSelect id="export-format" value={settings.format} onChange={event => {
            const format = event.target.value;
            if (format === 'files' || format === 'zip') updateSettings({ format });
          }}>
            <option value="files">{t('looseFiles')}</option>
            <option value="zip">ZIP</option>
          </NativeSelect>
        </Field>
        <Field orientation="horizontal">
          <Checkbox id="copy-path-setting" checked={settings.copyPath}
            onCheckedChange={checked => updateSettings({ copyPath: checked === true })} />
          <FieldLabel htmlFor="copy-path-setting">{t('copyPathSetting')}</FieldLabel>
        </Field>
        <Field>
          <FieldLabel htmlFor="after-copy">{t('afterCopy')}</FieldLabel>
          <NativeSelect id="after-copy" value={afterCopy.action} onChange={event => setAction(event.target.value)}>
            {Object.entries(actionOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </NativeSelect>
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
