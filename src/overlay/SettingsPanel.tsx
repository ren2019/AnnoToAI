import { useState } from 'react';
import { Button, Checkbox, Input, NativeSelect } from '@magpie-ui/react';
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
      <label htmlFor="toolbar-position">{t('position')}</label>
      <NativeSelect id="toolbar-position" value={toolbarPosition.kind} onChange={event => {
        const kind = event.target.value;
        if (kind === 'top' || kind === 'bottom') updateSettings({ toolbarPosition: { kind } });
        else updateSettings({ toolbarPosition: { kind: 'floating', x: 0.5, y: toolbarPosition.kind === 'bottom' ? 1 : 0 } });
      }}>
        <option value="bottom">{t('bottom')}</option>
        <option value="top">{t('top')}</option>
        <option value="floating">{t('floating')}</option>
      </NativeSelect>
      <label className="settings-row" htmlFor="default-tool">{t('defaultTool')}</label>
      <NativeSelect id="default-tool" value={settings.defaultTool} onChange={event => {
        const value = event.target.value;
        if (isDefaultTool(value)) updateSettings({ defaultTool: value });
      }}>
        <option value="callout">{t('calloutTool')}</option>
        <option value="click">{t('clickTool')}</option>
        <option value="text">{t('textTool')}</option>
      </NativeSelect>
      <fieldset className="settings-format settings-row">
        <legend>{t('saveFormat')}</legend>
        <label><input type="radio" name="export-format" checked={settings.format === 'files'}
          onChange={() => updateSettings({ format: 'files' })} /> {t('looseFiles')}</label>
        <label><input type="radio" name="export-format" checked={settings.format === 'zip'}
          onChange={() => updateSettings({ format: 'zip' })} /> ZIP</label>
      </fieldset>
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
      <label className="settings-row">{t('annotationColor')}
        <input type="color" value={settings.annotationColor} onChange={event => updateSettings({ annotationColor: event.target.value })} />
      </label>
      <Button className="settings-row" size="sm" variant="outline"
        onClick={() => updateSettings({ sidebarLayout: null })}>{t('resetSidebarLayout')}</Button>
      <Button type="button" className="settings-row" size="sm" variant="outline" disabled={historyClear === 'pending'}
        onClick={clearCommentHistory}>{t('clearCommentHistory')}</Button>
      {historyClear === 'success' && <p role="status">{t('commentHistoryCleared')}</p>}
      {historyClear === 'error' && <p role="alert">{t('clearCommentHistoryError')}</p>}
      <details className="settings-about">
        <summary>{t('about')} <span className="about-version">v{version}</span></summary>
        <picture>
          <source media="(prefers-color-scheme: dark)" srcSet={logoDark} />
          <img src={logoLight} width={28} height={28} alt="" />
        </picture>
        <p className="about-slogan">{t('aboutTagline')}</p>
        <p className="about-summary">{t('aboutSummary')}</p>
        <div className="about-links">
          <a href={repository} target="_blank" rel="noopener noreferrer" aria-label={t('github')} title={t('github')}><img src={githubIcon} width={16} height={16} alt="" /></a>
          <a href={`${repository}/issues`} target="_blank" rel="noopener noreferrer" aria-label={t('reportIssue')} title={t('reportIssue')}><img src={issueIcon} width={16} height={16} alt="" /></a>
        </div>
      </details>
    </div>
  </aside>;
}
