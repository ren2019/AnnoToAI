export async function retryCapture<T>(run: () => Promise<T>, wait = () => new Promise(resolve => setTimeout(resolve, 650))) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt === 3 || !/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND|too many capture/i.test(String(error))) throw error;
      await wait();
    }
  }
}
