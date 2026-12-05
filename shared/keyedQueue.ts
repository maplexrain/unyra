/**
 * 按键串行的任务队列：同一个 key 的任务一个接一个跑，不同 key 互不影响。
 *
 * 插件 KV 的 `kv.json.tmp -> kv.json` 重命名曾在连续保存时炸 ENOENT：
 * 两次写共用同一个临时文件，先完成的那次把它 rename 走了，后一次就找不到源文件。
 * 写文件本身是「读整份 → 改 → 原子替换」，必须按键串行，不能并发。
 */
export function createKeyedQueue(): <T>(key: string, task: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<void>>()
  return <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const prev = tails.get(key) ?? Promise.resolve()
    // 前一次失败也要继续跑后一次（失败已经回报给它的调用方）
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
