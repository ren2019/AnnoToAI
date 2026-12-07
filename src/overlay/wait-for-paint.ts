import { t } from '../shared/i18n';
export function waitForPaint(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let frame: number | undefined;
    const timeout = window.setTimeout(cancel, 2000);

    function cleanup() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearTimeout(timeout);
      document.removeEventListener('visibilitychange', visibility);
      signal.removeEventListener('abort', cancel);
    }

    function cancel() {
      cleanup();
      reject(new Error(t('inactiveCapture')));
    }

    function visibility() {
      if (document.hidden) {
        if (frame !== undefined) cancel();
        return;
      }
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          cleanup();
          resolve();
        });
      });
    }

    if (signal.aborted) {
      cancel();
      return;
    }
    document.addEventListener('visibilitychange', visibility);
    signal.addEventListener('abort', cancel);
    visibility();
  });
}
