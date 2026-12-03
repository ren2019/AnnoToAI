import { Button, Input, RadioGroup, RadioGroupItem, Separator } from '@magpie-ui/react';
import { ArrowUpRight, Copy, Download, Hash, Menu, MousePointer2, Square, Type, X } from 'lucide-react';

import type { Settings } from '../shared/settings';

const tools = [
  { id: 'select', label: '选择', icon: MousePointer2 },
  { id: 'rect', label: '矩形', icon: Square },
  { id: 'arrow', label: '箭头', icon: ArrowUpRight },
  { id: 'callout', label: '编号', icon: Hash },
  { id: 'text', label: '文字', icon: Type },
] as const;
export type Tool = typeof tools[number]['id'];

type Props = {
  tool: Tool;
  choose: (tool: Tool) => void;
  editing: 'callout' | 'text' | null;
  finishNote: (value: string | null) => void;
  exit: () => void;
  copy: () => void;
  busy: boolean;
  status: string;
  save: () => void;
  settings: Settings;
  setFormat: (format: Settings['format']) => void;
  settingsOpen: boolean;
  toggleSettings: () => void;
};

export function App({ tool, choose, editing, finishNote, exit, copy, busy, status, save, settings, setFormat, settingsOpen, toggleSettings }: Props) {
  return <div className="dock">
    {status && <div className="status" role="status">{status}</div>}
    {editing && <form className="editor" onSubmit={event => {
      event.preventDefault();
      const value = new FormData(event.currentTarget).get('note');
      finishNote(typeof value === 'string' ? value : '');
    }}>
      <label htmlFor="annotoai-note">{editing === 'text' ? '标注文字' : '备注（可选）'}</label>
      <Input id="annotoai-note" name="note" autoFocus required={editing === 'text'} maxLength={500} />
      <div className="editor-actions">
        <Button type="button" variant="outline" onClick={() => finishNote(null)}>取消</Button>
        <Button type="submit">确认</Button>
      </div>
    </form>}
    {settingsOpen && <section className="panel" aria-label="设置">
      <strong>另存形态</strong>
      <RadioGroup value={settings.format} onValueChange={value => setFormat(value === 'zip' ? 'zip' : 'files')}>
        <label><RadioGroupItem value="files" /> 散文件</label>
        <label><RadioGroupItem value="zip" /> ZIP</label>
      </RadioGroup>
    </section>}
    <div className="toolbar" role="toolbar" aria-label="AnnoToAI 标注工具">
      {tools.map(({ id, label, icon: Icon }) =>
        <Button key={id} variant="ghost" size="icon" aria-label={label} title={label} aria-pressed={tool === id}
          onClick={() => choose(id)}><Icon size={18} /></Button>)}
      <Separator decorative orientation="vertical" />
      <Button variant="secondary" size="sm" aria-label="复制本页" title="复制本页" disabled={busy} onClick={copy}>
        <Copy size={16} /><span className="action-text">复制本页</span>
      </Button>
      <Button variant="secondary" size="sm" aria-label="另存" title="另存" disabled={busy} onClick={save}>
        <Download size={16} /><span className="action-text">另存</span>
      </Button>
      <Separator decorative orientation="vertical" />
      <Button variant="ghost" size="icon" aria-label="设置" title="设置" aria-expanded={settingsOpen} onClick={toggleSettings}><Menu size={18} /></Button>
      <Button variant="ghost" size="icon" aria-label="退出标注" title="退出标注" onClick={exit}><X size={18} /></Button>
    </div>
  </div>;
}
