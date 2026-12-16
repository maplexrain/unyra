import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { loadMemoryMode, subscribeMemoryMode } from '../../../lib/memoryMode'
import { applyMemoryMasks, unwrapMemoryMasks } from '../../../lib/memoryMask'

/**
 * The **marking effect** for memory mode (the teaching document body attaches this
 * hook, see NodeNote):
 *
 * When the mode is on, the body goes through `lib/memoryMask`'s pure-DOM pipeline —
 * split each text block with Intl.Segmenter into 2~4-word chunks, and per coverage
 * (percent) mask a number of chunks laid out at even spacing + seed jitter. The mask
 * itself is CSS (.moji-mem-word: paper-color background + transparent text, :hover
 * reveals the original). Here we only handle three wiring jobs: when to run,
 * re-attach the observer after, and suspend while the Agent is writing.
 *
 * Seed persistence: the same seed always segments the same passage and masks the
 * same chunks; reopening the app does not reshuffle. 'Refresh random distribution'
 * changes the seed and re-segments / re-masks.
 */
export function useMemoryMode({
  bodyRef,
  docKey,
  suspended = false,
}: {
  bodyRef: RefObject<HTMLElement | null>
  /** Memory key (lib/memoryMode's memoryDocKey); undefined = this document does not support it (source view / note editing state) */
  docKey?: string
  /** The Agent is writing into this document: mask suspended for now (leaving it on would only repeatedly full-resegment and stall the main thread) */
  suspended?: boolean
}): void {
  const suspendedRef = useRef(suspended)
  const moRef = useRef<MutationObserver | null>(null)
  /** Late binding: observer and subscription are routed through it to the latest apply (react-compiler forward-reference solution) */
  const applyRef = useRef<() => void>(() => {})

  const apply = useCallback(() => {
    // Stop observing before touching the DOM: this change's echo does not enter the observer (otherwise apply→mutation→apply loops,
    // and the hovered mask would be rebuilt and flicker)
    moRef.current?.disconnect()
    const body = bodyRef.current
    if (!body) return
    // **Read fresh on use**: state is always taken from localStorage right now — the instant the slider is maxed out, apply sees 100
    const state = docKey ? loadMemoryMode(docKey) : { on: false, percent: 0, seed: 0 }
    body.classList.toggle('moji-memory-on', state.on)

    // Clean up the previous marks + word-level chunk masking + whole code-block cover (the pure DOM pipeline is in lib/memoryMask,
    // self-contained teardown, unit-testable directly). The suspended / closed / percent-0 short circuit happens here: the pipeline only takes {percent, seed}
    if (state.on && state.percent > 0 && !suspendedRef.current) {
      applyMemoryMasks(body, state)
    } else {
      unwrapMemoryMasks(body)
    }

    // Re-attach the observer (apply disconnects at the start: without this, later body changes go unwatched)
    if (moRef.current) moRef.current.observe(body, { childList: true, subtree: true })
  }, [bodyRef, docKey])

  // Late binding: observer and subscription always route to the latest apply
  useEffect(() => {
    applyRef.current = apply
  })

  // Body observation (one observer stays with this document's body for life): content changes re-segment after 300ms debounce
  // (do not chase every mutation while the Agent writes character by character); user actions (slider / refresh / toggle) do not go through here,
  // but through the **immediate** apply subscribed below — real-time response is the required convention.
  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    let timer: number | undefined
    const mo = new MutationObserver(() => {
      if (timer !== undefined) return
      timer = window.setTimeout(() => {
        timer = undefined
        applyRef.current()
      }, 300)
    })
    moRef.current = mo
    mo.observe(body, { childList: true, subtree: true })
    return () => {
      mo.disconnect()
      moRef.current = null
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [bodyRef])

  // Document key changed (switched document): remark immediately per the new state; every user action (slider drag /
  // refresh distribution / toggle) also remarks **immediately** — real-time response is the required convention
  useEffect(() => {
    applyRef.current()
    if (!docKey) return
    return subscribeMemoryMode((key) => {
      if (key === docKey) applyRef.current()
    })
  }, [docKey])

  // Suspended state flipped (Agent starts/ends writing): restore immediately / bring the mask back immediately
  useEffect(() => {
    suspendedRef.current = suspended
    applyRef.current()
  }, [suspended])
}
