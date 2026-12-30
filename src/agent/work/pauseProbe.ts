/** Wrap a run-loop pause predicate so an observed pause is remembered on the work run handle. */
export function pauseProbe(pauseRequested: () => boolean, markPaused: () => void): () => boolean {
  return () => {
    const paused = pauseRequested()
    if (paused) markPaused()
    return paused
  }
}