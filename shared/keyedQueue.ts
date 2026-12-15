/**
 * Keyed serial task queue: tasks with the same key run one after another, different keys do not block
 * each other.
 *
 * The plugin KV's `kv.json.tmp -> kv.json` rename used to blow up with ENOENT on consecutive saves:
 * two writes shared one temp file, the first to finish renamed it away, and the second found no
 * source. A write is 'read the whole file → modify → atomic replace', so it must be serialized per
 * key, never concurrent.
 */
export function createKeyedQueue(): <T>(key: string, task: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<void>>()
  return <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const prev = tails.get(key) ?? Promise.resolve()
    // keep running later tasks even after an earlier failure (the failure was already reported to its caller)
    const result = prev.then(task, task)
    const settled = result.then(
      () => undefined,
      () => undefined,
    )
    tails.set(key, settled)
    void settled.then(() => {
      if (tails.get(key) === settled) tails.delete(key)
    })
    return result
  }
}
