import { t } from './i18n.ts';
export type Capture = { png: string; zoom: number };
export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };

export async function send<T>(message: { type: string } & Record<string, unknown>) {
  if (!chrome.runtime?.id) throw new Error(t('extensionUpdated'));
  const reply: Reply<T> | undefined = await chrome.runtime.sendMessage(message);
  if (reply?.ok) return reply.value;
  throw new Error(reply?.error ?? t('noResponse'));
}
