/**
 * Coalesces high frequency stream events into bounded UI updates. Canonical parts are
 * still updated for every event; this only limits React snapshots to about 30 fps.
 */
export const STREAMING_PUBLISH_INTERVAL_MS = 32;

export function createStreamingPublisher(
  publish: () => void,
  intervalMs = STREAMING_PUBLISH_INTERVAL_MS,
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const publishNow = () => {
    if (disposed) return;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    publish();
  };

  return {
    schedule(immediate = false) {
      if (disposed) return;
      if (immediate) {
        publishNow();
      } else if (timer === null) {
        timer = setTimeout(() => {
          timer = null;
          if (!disposed) publish();
        }, intervalMs);
      }
    },
    flush() {
      if (timer !== null) publishNow();
    },
    dispose() {
      disposed = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
