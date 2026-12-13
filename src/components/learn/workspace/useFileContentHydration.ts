/**
 * 文件节点的后台内容摘要同步：首次见到一份 `.exam.xml` / `.lesson.xml` / 超级文档
 * `.html` 就用真实文件回填 `data.exam` / `viewerMeta`，修掉「卡面有题、考试 0 题」
 * 「课堂明明有画面却还是空壳」的历史脏缓存。
 *
 * 不在每次渲染都读盘：每个节点用 `updatedAt + url + 摘要` 做签名，读过一次就跳过；
 * 同步本身没有变化时不会 set，避免 effect → set → effect 的死循环。
 */
import { useEffect, useRef } from 'react'
import type { LearnStore } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { syncExamFileNode } from '../../../learn/v4/examFileSync'
import { syncLessonFileNode } from '../../../learn/v4/lessonFileSync'
import { syncSuperdocFileNode } from '../../../learn/v4/superdocFileSync'

type Syncable = NodeRecord<'file'> & { __kind: 'exam' | 'lesson' | 'superdoc' }

function syncableOf(node: unknown): Syncable | null {
  if (!node || typeof node !== 'object') return null
  const rec = node as NodeRecord
  if (rec.kind !== 'file') return null
  const data = (rec as NodeRecord<'file'>).data
  if (data.fileKind === 'web' || /^https?:/i.test(data.url ?? '')) return null
  if (data.viewer === 'classroom' || /\.lesson\.xml$/i.test(data.url ?? '')) {
    return { ...(rec as NodeRecord<'file'>), __kind: 'lesson' as const }
  }
  if (data.viewer === 'superdoc') {
    return { ...(rec as NodeRecord<'file'>), __kind: 'superdoc' as const }
  }
  if (data.viewer === 'exam' || /\.exam\.xml$/i.test(data.url ?? '')) {
    return { ...(rec as NodeRecord<'file'>), __kind: 'exam' as const }
  }
  return null
}

function signatureOf(job: Syncable): string {
  return [
    job.updatedAt,
    job.data.url ?? '',
    job.data.viewer ?? '',
    job.data.viewerMeta?.questions ?? 'none',
    job.data.viewerMeta?.scenes ?? 'none',
    job.data.viewerMeta?.chars ?? 'none',
    job.data.contentEmpty ?? 'none',
  ].join(':')
}

function syncJob(job: Syncable, store: LearnStore) {
  return job.__kind === 'lesson'
    ? syncLessonFileNode(store, job.id)
    : job.__kind === 'superdoc'
      ? syncSuperdocFileNode(store, job.id)
      : syncExamFileNode(store, job.id)
}

export function useFileContentHydration({
  store,
  set,
}: {
  store: LearnStore
  set: (s: LearnStore) => void
}): void {
  const seen = useRef(new Map<string, string>())
  const running = useRef(new Set<string>())
  const latest = useRef(store)
  latest.current = store
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    const jobs: Array<{ job: Syncable; signature: string }> = []
    for (const node of Object.values(store.nodes)) {
      const job = syncableOf(node)
      if (!job) continue
      const signature = signatureOf(job)
      if (seen.current.get(job.id) === signature) continue
      if (running.current.has(job.id)) continue
      jobs.push({ job, signature })
    }
    if (!jobs.length) return

    void (async () => {
      for (const { job: queued, signature } of jobs) {
        if (!alive.current) return
        running.current.add(queued.id)
        try {
          /*
           * 每次从 latest 取当前 store：读盘期间用户可能已经改了别的节点，
           * 用旧快照回写会把那些改动覆盖掉。节点被删了就跳过。
           */
          const current = latest.current
          if (!current.nodes[queued.id]) continue
          let result = await syncJob(queued, current)
          /*
           * 读盘是异步的：期间用户 / agent 可能已经改了别的节点。若快照已过期，
           * 不把旧 store 直接写回去（会覆盖那笔改动），而是在最新 store 上再做一次。
           */
          if (result.ok && latest.current !== current) {
            const fresh = latest.current
            if (!fresh.nodes[queued.id]) continue
            result = await syncJob(queued, fresh)
          }
          /*
           * 只有真读到文件才记账。读失败（文件还没落盘 / native 尚未就绪）不写 seen，
           * 下一次 store 变化还会重试，不能因为一次瞬时失败把节点永久判成「已同步」。
           */
          if (result.ok) {
            const fresh = latest.current.nodes[queued.id]
            const freshJob = fresh ? syncableOf(fresh) : null
            seen.current.set(queued.id, freshJob ? signatureOf(freshJob) : signature)
            if (alive.current && result.changed) set(result.store)
          }
        } catch {
          // 读不到 / XML 坏掉不让后台效果打断画布；开始考试前还有一次显式同步。
        } finally {
          running.current.delete(queued.id)
        }
      }
    })()
  }, [store, set])
}
