const RETRY_DELAYS = [800, 2000, 4500];
const FALLBACK = '/poster-placeholder.svg';

// Retry the exact selected size. Failed proxy responses are not cacheable.
export function createPosterRecovery({ schedule = setTimeout, cancel = clearTimeout } = {}) {
  let attempts = 0, timer, disposed = false;
  return {
    onError(event) {
      const image = event.currentTarget;
      if (disposed || timer !== undefined || image.src.endsWith(FALLBACK)) return;
      const original = image.currentSrc || image.src;
      if (attempts >= RETRY_DELAYS.length) {
        image.removeAttribute('srcset');
        image.src = FALLBACK;
        return;
      }
      timer = schedule(() => {
        timer = undefined;
        if (!disposed) {
          image.removeAttribute('srcset');
          image.src = original;
        }
      }, RETRY_DELAYS[attempts++]);
    },
    dispose() {
      disposed = true;
      if (timer !== undefined) cancel(timer);
      timer = undefined;
    },
  };
}
