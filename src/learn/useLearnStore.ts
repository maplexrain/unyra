import { useCallback, useEffect, useRef, useState } from 'react'
import type { LearnStore } from './types'
import { emptyLearnStore, flushLearnStore, loadLearnStore, saveLearnStore } from './store'
import { reconcileCurrentGoal } from './groups/currentGoal'
import { setLiveLearnStore, setLiveLearnUpdater } from './store/live'
import { flushCommitsSync } from '../lib/storage'
import { initVfsStoreSync, registerStoreSyncListener } from '../vfs'

/**
 * React state container for learning data: single store state, 500ms debounced
 * persist, fallback save before unmount / tab close. Persist progress keeps no
 * separate React state, to avoid re-rendering the whole learning area when saving
 * finishes.
 *
 * Data is already read into memory at startup (see lib/boot.ts), so the initial value
 * here is still taken synchronously; the UI need not wait on a "loading". Writing
 * disk is async; the last change inside the debounce window is covered by the
 * synchronous persist in beforeunload.
 *
 * Exposes only "read + generic update + save now"; concrete graph operations and AI
 * flows stay orchestrated in LearnWorkspace, keeping this layer thin enough.
 */
export function useLearnStore() {
  const [store, setStore] = useState<LearnStore>(() => loadLearnStore() ?? emptyLearnStore())

  // ref updates synchronously only in set (not assigned during render): async flows after await get the latest snapshot
  const storeRef = useRef(store)
  const firstRender = useRef(true)

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    const t = window.setTimeout(() => {
      /*
       * Persistence is **JSON serialization of the whole store** (10.7ms single in trace);
       * inserted mid-frame it is a visible dropped frame (2026-12-04 perf optimization).
       * Debounce to 500ms, then wait for browser idle, do not fight the animation / input for
       * the main thread; `timeout` covers "never goes idle", so data is not left unsaved.
       */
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
    // Do not deregister here: the new instance overwrites at once when the component remounts; keeping one old reference is just one extra pointer in memory,
    // but it avoids the race where "new instance mounted, old instance unmounted and nulled the path".
    setLiveLearnStore(storeRef.current)
  }, [])

  useEffect(() => {
    // Before window close: queue the current state first, then persist synchronously.
    // Async writes cannot queue at this point, so the synchronous path must be used (see lib/storage).
    const flush = () => {
      saveLearnStore(storeRef.current)
      flushCommitsSync()
    }
    window.addEventListener('beforeunload', flush)
    return () => window.removeEventListener('beforeunload', flush)
  }, [])

  useEffect(() => {
    initVfsStoreSync()
    return registerStoreSyncListener((updater) => {
      const next = updater(storeRef.current)
      storeRef.current = next
      setStore(next)
    })
  }, [])

  /**
   * Write a new store directly. Graph operations generate UUIDs / timestamps, non-pure
   * logic; they cannot go into a setState updater (StrictMode calls it twice), so the
   * caller computes the result on the latest snapshot first, then replaces wholesale.
   */
  /** The snapshot used on last render: set uses it to judge whether the caller touched the side-written fields */
  const renderedRef = useRef(store)
  useEffect(() => {
    renderedRef.current = store
  }, [store])

  /**
   * Write a new store directly. Graph operations generate UUIDs / timestamps, non-pure
   * logic; they cannot go into a setState updater (StrictMode calls it twice), so the
   * caller computes the result on the latest snapshot first, then replaces wholesale.
   *
   * **Side fields need a guard**: reading records are written by patchQuiet (ref only,
   * no re-render), so they may be old in the "render-time snapshot". Whoever takes
   * that snapshot to compute next and hands it back (lots of `set(updateNode(store,
   * …))` in the UI are this pattern) would silently wipe the tens of seconds read in
   * between these two renders — object identity is the only clue to tell "he did not
   * touch this field": if what comes back is still the render-time object, he did not
   * touch it, and the latest ref copy wins.
   */
  const set = useCallback((next: LearnStore) => {
    /*
     * "Current goal" converges at the **single write entry** (see
     * groups/currentGoal): tabs of every goal in a tab group live in the same slot; tab
     * bar / explorer / top bar read activeGoalId, while agent-page sessions bucket by
     * the goal bound to the tab itself — the goal-blind landing points in between
     * (settle fixing active, switching goals taking "first tab of this goal") land on
     * another goal's agent page and two sets of "current goal" appear on screen.
     * Aligning every write entry point is endless; close it in one place here.
     */
    const reconciled = reconcileCurrentGoal(next)
    storeRef.current = reconciled
    setLiveLearnStore(reconciled)
    setStore(reconciled)
  }, [])

  /** Read the latest committed store, for async flows after await to take a baseline */
  const getLatest = useCallback(() => storeRef.current, [])

  /**
   * Change the store quietly once: update ref only and queue persist, **no React
   * re-render**.
   *
   * Reading records accumulate per second and settle every 30s: going through set()
   * would re-render the whole learning area every half minute, while persist only
   * needs the store object to be latest. The premise for using it is also here —
   * **this field does not take part in rendering**. If a UI later shows reading time
   * live, it must go back to set() or open a separate subscription.
   */
  const patchQuiet = useCallback((fn: (s: LearnStore) => LearnStore) => {
    storeRef.current = fn(storeRef.current)
    setLiveLearnStore(storeRef.current)
    saveLearnStore(storeRef.current)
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
