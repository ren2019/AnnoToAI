import { t } from '../shared/i18n';
export function waitForPaint(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let frame = 0;
    const timeout = window.setTimeout(cancel, 2000);

    function cleanup() {
      cancelAnimationFrame(frame);
      clearTimeout(timeout);
      document.removeEventListener('visibilitychange', visibility);
      signal.removeEventListener('abort', cancel);
    }

    function cancel() {
      cleanup();
      reject(new Error(t('inactiveCapture')));
    }

    function visibility() {
      if (document.hidden) cancel();
    }

    if (document.hidden || signal.aborted) {
      cancel();
      return;
    }
    document.addEventListener('visibilitychange', visibility);
    signal.addEventListener('abort', cancel);
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        cleanup();
        resolve();
      });
    });
  });
}
