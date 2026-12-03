export type Capture = { png: string; zoom: number };
export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };

export async function send<T>(message: { type: string } & Record<string, unknown>) {
  if (!chrome.runtime?.id) throw new Error('扩展已更新，请刷新此页后重新开启标注');
  const reply: Reply<T> | undefined = await chrome.runtime.sendMessage(message);
  if (reply?.ok) return reply.value;
  throw new Error(reply?.error ?? '扩展未响应，请刷新此页后重试');
}
