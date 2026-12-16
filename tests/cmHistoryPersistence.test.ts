import { describe, it, expect, beforeEach, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { history, undo } from '@codemirror/commands'
import {
  saveEditorHistory,
  loadEditorHistory,
  debouncedSaveEditorHistory,
  flushEditorHistory,
  clearEditorHistory,
  createRestoredEditorState,
} from '../src/lib/cmHistoryPersistence'

describe('cmHistoryPersistence 撤销历史持久化与防抖测试', () => {
  const store = new Map<string, string>()

  beforeEach(() => {
    store.clear()
    ;(globalThis as any).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
      get length() {
        return store.size
      },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
    }
    flushEditorHistory()
    vi.useRealTimers()
  })

  it('能正确持久化撤销历史并恢复到新 EditorState 中成功撤销', () => {
    const key = 'test-doc-1'
    let state = EditorState.create({
      doc: 'initial text',
      extensions: [history()],
    })

    // Make two edits
    state = state.update({ changes: { from: 12, insert: ' and more' } }).state
    state = state.update({ changes: { from: 21, insert: ' text' } }).state
    expect(state.doc.toString()).toBe('initial text and more text')

    // Save the history
    saveEditorHistory(key, state)

    const savedHistory = loadEditorHistory(key)
    expect(savedHistory).toBeDefined()
    expect(savedHistory?.history.done.length).toBeGreaterThan(0)

    // Rebuild a fresh state and load that history back
    let state2 = createRestoredEditorState(state.doc.toString(), [history()], savedHistory)

    expect(state2.doc.toString()).toBe('initial text and more text')

    // Run undo
    const res1 = undo({
      state: state2,
      dispatch: (tr) => {
        state2 = tr.state
      },
    })
    expect(res1).toBe(true)
    expect(state2.doc.toString()).toBe('initial text')
  })

  it('防抖功能正常延后写入，且 flushEditorHistory 能立即同步落盘', () => {
    vi.useFakeTimers()
    const key = 'test-doc-debounced'
    let state = EditorState.create({
      doc: 'start',
      extensions: [history()],
    })
    state = state.update({ changes: { from: 5, insert: ' edit' } }).state

    debouncedSaveEditorHistory(key, state, 300)
    // Before 300ms, nothing persisted yet
    expect(loadEditorHistory(key)).toBeNull()

    // Advance 150ms and call the debounced save again
    vi.advanceTimersByTime(150)
    debouncedSaveEditorHistory(key, state, 300)
    expect(loadEditorHistory(key)).toBeNull()

    // Call flush to persist immediately
    flushEditorHistory(key)
    expect(loadEditorHistory(key)).not.toBeNull()

    clearEditorHistory(key)
    expect(loadEditorHistory(key)).toBeNull()
  })
})
