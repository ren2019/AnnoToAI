import { Button } from '@magpie-ui/react';
import magpie from '@magpie-ui/react/styles.css?inline';
import { X } from 'lucide-react';
import { createRoot } from 'react-dom/client';

let close: (() => void) | undefined;

function toggle() {
  if (close) return close();
  const host = document.createElement('div');
  host.id = 'annotoai';
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = magpie + '.toolbar{pointer-events:auto;position:fixed;bottom:16px;left:50%;transform:translateX(-50%);font:14px system-ui}';
  const content = document.createElement('div');
  content.dataset.theme = 'light';
  content.className = 'toolbar';
  shadow.append(style, content);
  document.documentElement.append(host);
  const root = createRoot(content);
  const listeners = new AbortController();
  close = () => {
    listeners.abort();
    root.unmount();
    host.remove();
    close = undefined;
  };
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') close?.();
  }, { signal: listeners.signal });
  root.render(<Button onClick={close}><X size={16} />退出标注</Button>);
}

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message?.type === 'toggle') {
    toggle();
    respond(true);
  }
});
toggle();
