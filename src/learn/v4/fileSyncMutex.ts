/**
 * Per-node mutex for file ↔ node sync (exam / classroom / superdoc).
 *
 * The UI's background hydration and the agent's post-write sync can both observe the same file
 * node at the same time. Without serialization both try to read, rename, and write the node back;
 * the slower one then overwrites the faster one's result or reports a bogus ENOENT from the
 * already-moved file. All sync entry points acquire this lock and read the latest store inside it.
 */
const chains = new Map<string, Promise<unknown>>()

export function withFileSyncLock<T>(nodeId: string, task: () => Promise<T>): Promise<T> {
  const prev = chains.get(nodeId) ?? Promise.resolve()
  const run = prev.catch(() => undefined).then(task)
  chains.set(nodeId, run)
  void run.finally(() => {
    if (chains.get(nodeId) === run) chains.delete(nodeId)
  }).catch(() => undefined)
  return run
}