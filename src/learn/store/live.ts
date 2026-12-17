/**
 * Module-level entry for the live LearnStore copy (see live.ts) + a write bridge.
 *
 * The write bridge lets non-React code (setting modules, schedule sound form in the setting
 * center) apply a pure store transformer through the mounted useLearnStore instance, so the
 * change goes through the same commit / persist / re-render path as UI actions.
 */
import { useSyncExternalStore } from 'react'
import type { LearnStore } from '../types'
import { loadLearnStore } from './persist'

let live: LearnStore | null = null
let updater: ((fn: (store: LearnStore) => LearnStore) => void) | null = null
const listeners = new Set<() => void>()

/** Called by useLearnStore on every new store commit */
export function setLiveLearnStore(store: LearnStore | null): void {
  live = store
  for (const cb of [...listeners]) cb()
}

/** Latest store copy. Falls back to the one read at startup when the React container has not mounted yet. */
export function liveLearnStore(): LearnStore | null {
  return live ?? loadLearnStore()
}

/** Called by useLearnStore on mount; allows remote (setting module) commits */
export function setLiveLearnUpdater(fn: ((fn: (store: LearnStore) => LearnStore) => void) | null): void {
  updater = fn
}

/** Apply a pure transformer to the live store; returns false when no store container is mounted. */
export function updateLiveLearnStore(fn: (store: LearnStore) => LearnStore): boolean {
  if (!updater) return false
  updater(fn)
  return true
}

export function subscribeLiveLearnStore(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** React hook: live LearnStore snapshot, re-renders on every store commit */
export function useLiveLearnStore(): LearnStore | null {
  return useSyncExternalStore(subscribeLiveLearnStore, liveLearnStore, liveLearnStore)
}