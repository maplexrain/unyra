import { useCallback, useEffect, useRef, useState } from 'react'
import type { LearnStore } from './types'
import { emptyLearnStore, flushLearnStore, loadLearnStore, saveLearnStore } from './store'
import { reconcileCurrentGoal } from './groups/currentGoal'
import { setLiveLearnStore, setLiveLearnUpdater } from './store/live'
import { LearnStoreHistory, rebaseStaleWrite, storeRevisionOf } from './store/staleGuard'
import { flushCommitsSync } from '../lib/storage'
import { initVfsStoreSync, registerStoreSyncListener } from '../vfs'

/**
 * React state container for learning data: single store state, 500ms debounced
 * persist, fallback save before unmount / tab close. Persist progress keeps no
 * separate React state, to avoid re-rendering the whole learning area when saving
 * finishes.
 */
export function useLearnStore() {
  const [store, setStore] = useState<LearnStore>(() => loadLearnStore() ?? emptyLearnStore())

  // ref updates synchronously only in set (not assigned during render): async flows after await get the latest snapshot
  const storeRef = useRef(store)
  const firstRender = useRef(true)
  const historyRef = useRef<LearnStoreHistory | null>(null)
  if (!historyRef.current) historyRef.current = new LearnStoreHistory()
  const history = historyRef.current
  history.ensure(store)

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    const t = window.setTimeout(() => {
      const write = (): void => {
        saveLearnStore(storeRef.current)
      }
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(write, { timeout: 1200 })
      } else {
        write()
      }
    }, 500)
    return () => window.clearTimeout(t)
  }, [store])

  useEffect(() => {
    // A read-only path for deep components that "do not know the store but need to reverse-lookup an entity by id" (see store/live).
    setLiveLearnStore(storeRef.current)
  }, [])

  useEffect(() => {
    const flush = () => {
      saveLearnStore(storeRef.current)
      flushCommitsSync()
    }
    window.addEventListener('beforeunload', flush)
    return () => window.removeEventListener('beforeunload', flush)
  }, [])

  /**
   * Write a new store directly. Graph operations generate UUIDs / timestamps, non-pure
   * logic; they cannot go into a setState updater (StrictMode calls it twice), so the
   * caller computes the result on the latest snapshot first, then replaces wholesale.
   *
   * Stale-snapshot guard: incoming values derived from an older store snapshot (render-time
   * `store`, async closure after an await) are three-way rebased onto the current store instead
   * of rolling back agent/work node writes. See store/staleGuard.
   */
  const set = useCallback((next: LearnStore) => {
    const history = historyRef.current as LearnStoreHistory
    const cur = storeRef.current
    const curRev = history.ensure(cur)
    const incomingRev = storeRevisionOf(next)
    let resolved = next
    if (incomingRev !== undefined && incomingRev !== curRev) {
      const base = history.get(incomingRev)
      if (base && base !== cur) resolved = rebaseStaleWrite(base, cur, next).store
    }
    const reconciled = reconcileCurrentGoal(resolved)
    if (reconciled === cur) return
    // Never mutate a store object kept in the revision history (callers may hold it as a base).
    const finalStore =
      history.get(storeRevisionOf(reconciled)) === reconciled ? ({ ...reconciled } as LearnStore) : reconciled
    history.next(finalStore)
    storeRef.current = finalStore
    setLiveLearnStore(finalStore)
    setStore(finalStore)
  }, [])

  useEffect(() => {
    initVfsStoreSync()
    return registerStoreSyncListener((updater) => {
      set(updater(storeRef.current))
    })
  }, [set])

  /** Read the latest committed store, for async flows after await to take a baseline */
  const getLatest = useCallback(() => storeRef.current, [])

  /**
   * Change the store quietly once: update ref only and queue persist, no React re-render.
   * Still re-stamped in the revision ring so later render-snapshot writes cannot be treated as fresh.
   */
  const patchQuiet = useCallback((fn: (s: LearnStore) => LearnStore) => {
    const history = historyRef.current as LearnStoreHistory
    const prev = storeRef.current
    const next = fn(prev)
    if (next === prev) return
    const stamped =
      history.get(storeRevisionOf(next)) === next ? ({ ...next } as LearnStore) : next
    history.ensure(prev)
    history.next(stamped)
    storeRef.current = stamped
    setLiveLearnStore(stamped)
    saveLearnStore(stamped)
  }, [])

  /** Persist immediately (Ctrl+S); let the caller show "saved" only after the write truly finishes */
  const flush = useCallback(async () => {
    saveLearnStore(storeRef.current)
    await flushLearnStore()
  }, [])

  // Write bridge for non-React callers (setting modules): commits through the same set() path
  useEffect(() => {
    setLiveLearnUpdater((fn) => set(fn(storeRef.current)))
    return () => setLiveLearnUpdater(null)
  }, [set])

  return { store, set, getLatest, patchQuiet, flush }
}