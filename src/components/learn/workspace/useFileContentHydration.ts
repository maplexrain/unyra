/**
 * Background summary sync for file nodes: the first time a `.exam.xml` / `.lesson.xml` / super-doc
 * `.html` is seen, refill `data.exam` / `viewerMeta` from the real file, fixing historical dirty
 * cache such as 'card shows a question but exam lists 0' and 'classroom clearly has visuals but
 * still an empty shell'.
 *
 * It does not read disk on every render: each node is signed by `updatedAt + url + summary`, and
 * once read it is skipped; if the sync itself changed nothing it does not set, avoiding an
 * effect → set → effect loop.
 */
import { useEffect, useRef } from 'react'
import type { LearnStore } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { syncExamFileNode } from '../../../learn/v4/examFileSync'
import { syncLessonFileNode } from '../../../learn/v4/lessonFileSync'
import { syncSuperdocFileNode } from '../../../learn/v4/superdocFileSync'
import { withFileSyncLock } from '../../../learn/v4/fileSyncMutex'
import { rebaseSyncedNode } from '../../../learn/ops/assemble'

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
  getLatest,
}: {
  store: LearnStore
  set: (s: LearnStore) => void
  /** Fresh store reader; without it the render-time ref is used (legacy callers/tests) */
  getLatest?: () => LearnStore
}): void {
  const seen = useRef(new Map<string, string>())
  const running = useRef(new Set<string>())
  const latest = useRef(store)
  latest.current = store
  const readLatest = (): LearnStore => (getLatest ? getLatest() : latest.current)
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
           * Take the current store from latest each time: during the read the user may have edited
           * other nodes, and writing back an old snapshot would overwrite those changes. Skip if the
           * node was deleted. Serialize with the agent's post-write sync so both cannot rename the
           * same file at once.
           */
          const runSync = async () => {
            const current = readLatest()
            if (!current.nodes[queued.id]) return null
            let result = await syncJob(queued, current)
            /*
             * Reading is async: meanwhile the user / agent may have edited other nodes. If the snapshot
             * is stale, do not write the old store back (it would overwrite that edit); redo the sync
             * on the latest store.
             */
            if (result.ok && readLatest() !== current) {
              const fresh = readLatest()
              if (!fresh.nodes[queued.id]) return null
              result = await syncJob(queued, fresh)
            }
            return result
          }
          const result = await withFileSyncLock(queued.id, runSync)
          if (!result) continue
          /*
           * Only record after a file was actually read. A failed read (file not persisted yet / native
           * not ready) does not write seen, so the next store change retries; a transient failure
           * must not permanently mark the node 'synced'.
           */
          if (result.ok) {
            const live = readLatest()
            const fresh = live.nodes[queued.id]
            const freshJob = fresh ? syncableOf(fresh) : null
            seen.current.set(queued.id, freshJob ? signatureOf(freshJob) : signature)
            if (alive.current && result.changed) {
              // Rebase only the synced node onto the live store: a whole-store write would roll back
              // nodes created by agent/work while the file read was in flight.
              const rebased = rebaseSyncedNode(live, result.store, queued.id)
              if (rebased) set(rebased)
            }
          }
        } catch {
          // If the file cannot be read / the XML is broken, do not let the background effect interrupt the canvas; there is an explicit sync before starting an exam.
        } finally {
          running.current.delete(queued.id)
        }
      }
    })()
  }, [store, set])
}
