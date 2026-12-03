import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export async function recordPage(context, page, out) {
  const cdp = await context.newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    frames.push({ data, time: metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: 1400, maxHeight: 920 });
  return async () => {
    await cdp.send('Page.stopScreencast');
    await cdp.detach();
    if (!frames.length) throw new Error('Chromium did not produce demo frames');
    const folder = resolve(out, 'demo-frames');
    await mkdir(folder, { recursive: true });
    const manifest = [];
    for (const [i, frame] of frames.entries()) {
      const name = `frame-${i}.jpg`;
      const gap = i + 1 < frames.length ? frames[i + 1].time - frame.time : 1;
      await writeFile(resolve(folder, name), Buffer.from(frame.data, 'base64'));
      manifest.push(`file '${name}'\nduration ${Math.min(2.2, Math.max(0.07, gap)).toFixed(3)}`);
    }
    manifest.push(`file 'frame-${frames.length - 1}.jpg'`);
    const list = resolve(folder, 'frames.ffconcat');
    await writeFile(list, manifest.join('\n') + '\n');
    const video = resolve(out, 'single-page-demo.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list,
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-r', '15', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', video]);
    return video;
  };
}
