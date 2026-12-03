import { Badge, Button, Input, RadioGroup, RadioGroupItem, Separator } from '@magpie-ui/react';
import { ArrowLeftRight, ArrowUpRight, Copy, CopyPlus, Download, Hash, Menu, MousePointer2, Redo2, Square, Type, Undo2, X } from 'lucide-react';

import { marker, numbered, type Annotation, type Comment } from '../shared/annotations';
import type { Settings } from '../shared/settings';

const tools = [
  { id: 'select', label: '选择', icon: MousePointer2 },
  { id: 'rect', label: '矩形', icon: Square },
  { id: 'arrow', label: '箭头', icon: ArrowUpRight },
  { id: 'callout', label: '编号', icon: Hash },
  { id: 'text', label: '文字', icon: Type },
  { id: 'pair', label: '关系', icon: ArrowLeftRight, tip: '关系：先点一个，再点另一个' },
] as const;
export type Tool = typeof tools[number]['id'];

type Props = {
  tool: Tool;
  choose: (tool: Tool) => void;
  editing: Comment | null;
  finishNote: (value: string | null) => void;
  exit: () => void;
  copy: () => void;
  copyAll: () => void;
  copyText: (() => void) | null;
  busy: boolean;
  status: string;
  save: () => void;
  settings: Settings;
  setFormat: (format: Settings['format']) => void;
  panel: 'settings' | 'list' | null;
  togglePanel: (name: 'settings' | 'list') => void;
  items: Annotation[];
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  locate: (item: Annotation) => void;
  remove: (id: string) => void;
  clear: () => void;
};

const itemNames = { rect: '矩形', arrow: '箭头', callout: '编号', text: '文字', pair: '关系' };

export function App(props: Props) {
  const { tool, choose, editing, finishNote, exit, copy, busy, status, save, settings, setFormat, panel, togglePanel } = props;
  const numbers = new Map(numbered(props.items).map(item => [item.id, item.n]));
  return <div className="dock">
    {status && <div className="status" role="status">{status}
      {props.copyText && <Button size="sm" variant="outline" onClick={props.copyText}>复制文字</Button>}
    </div>}
    {editing && <form key={editing.id} className="editor" onSubmit={event => {
      event.preventDefault();
      const value = new FormData(event.currentTarget).get('note');
      finishNote(typeof value === 'string' ? value : '');
    }}>
      <label htmlFor="annotoai-note">{editing.type === 'text' ? '标注文字' : '备注（可选）'}</label>
      <Input id="annotoai-note" name="note" defaultValue={editing.note} autoFocus required={editing.type === 'text'} maxLength={500} />
      <div className="editor-actions">
        <Button type="button" variant="outline" onClick={() => finishNote(null)}>取消</Button>
        <Button type="submit">确认</Button>
      </div>
    </form>}
    {panel === 'list' && <section className="panel" aria-label="本页标注列表">
      <div className="panel-heading"><strong>本页标注</strong>
        <Button size="sm" variant="outline" disabled={!props.items.length} onClick={props.clear}>清空本页</Button>
      </div>
      {props.items.length === 0 && <p>本页还没有标注。</p>}
      {props.items.map(item => {
        const n = numbers.get(item.id);
        const text = ('note' in item && item.note) || itemNames[item.type];
        return <div key={item.id} className="annotation-row">
          <Button size="sm" variant="ghost" onClick={() => props.locate(item)}>{n ? marker(n) + ' ' : ''}{text}</Button>
          <Button size="icon" variant="ghost" aria-label={`删除 ${text}`} onClick={() => props.remove(item.id)}><X size={15} /></Button>
        </div>;
      })}
    </section>}
    {panel === 'settings' && <section className="panel" aria-label="设置">
      <strong>另存形态</strong>
      <RadioGroup value={settings.format} onValueChange={value => setFormat(value === 'zip' ? 'zip' : 'files')}>
        <label><RadioGroupItem value="files" /> 散文件</label>
        <label><RadioGroupItem value="zip" /> ZIP</label>
      </RadioGroup>
    </section>}
    <div className="toolbar" role="toolbar" aria-label="AnnoToAI 标注工具">
      {tools.map(({ id, label, icon: Icon, ...display }) =>
        <Button key={id} variant="ghost" size="icon" aria-label={label} title={'tip' in display ? display.tip : label} aria-pressed={tool === id}
          onClick={() => choose(id)}><Icon size={18} /></Button>)}
      <Button size="icon" variant="ghost" aria-label="撤销" title="撤销" disabled={busy || !props.canUndo} onClick={props.undo}><Undo2 size={16} /></Button>
      <Button size="icon" variant="ghost" aria-label="重做" title="重做" disabled={busy || !props.canRedo} onClick={props.redo}><Redo2 size={16} /></Button>
      <Separator decorative orientation="vertical" />
      <Button variant="secondary" size="sm" aria-label="复制本页" title="复制本页" disabled={busy} onClick={copy}>
        <Copy size={16} /><span className="action-text">复制本页</span>
      </Button>
      <Button variant="secondary" size="sm" aria-label="复制全部" title="复制全部" disabled={busy} onClick={props.copyAll}>
        <CopyPlus size={16} /><span className="action-text">复制全部</span>
      </Button>
      <Button variant="secondary" size="sm" aria-label="另存" title="另存" disabled={busy} onClick={save}>
        <Download size={16} /><span className="action-text">另存</span>
      </Button>
      <Separator decorative orientation="vertical" />
      <Button variant="ghost" size="icon" aria-label="本页标注列表" title="本页标注列表" aria-expanded={panel === 'list'} onClick={() => togglePanel('list')}><Badge>{props.items.length}</Badge></Button>
      <Button variant="ghost" size="icon" aria-label="设置" title="设置" aria-expanded={panel === 'settings'} onClick={() => togglePanel('settings')}><Menu size={18} /></Button>
      <Button variant="ghost" size="icon" aria-label="退出标注" title="退出标注" onClick={exit}><X size={18} /></Button>
    </div>
  </div>;
}
