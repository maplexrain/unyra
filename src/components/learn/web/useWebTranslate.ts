/**
 * Web translation and dynamic listening mechanism (split out of WebTabLayer): whole-page
 * bilingual translation, selection translation, side-by-side toggle, clearing translations,
 * and MutationObserver dynamic-content listening (incremental translation after scroll
 * loading / SPA navigation). The 'translating' state and prompt toast live here too;
 * subscription to translation commands initiated by the main-process context menu belongs
 * here as well. The host side (WebTabLayer) only consumes the returned state and callbacks.
 */
import { useEffect, useRef, useState } from 'react'
import { isElectron, native, type WebTranslatePayload } from '../../../lib/native'
import { getLocale, t } from '../../../i18n'
import { webviewByWcId, webviewOf } from '../../../learn/web/webviewRegistry'
import { translateBatch, translateSingle, type TranslationEngine } from '../../../learn/web/translator'
import { runGuestScript } from '../../../learn/web/guestScript'
import {
  buildClearTranslationsScript,
  buildExtractBlocksScript,
  buildInsertTranslationsScript,
  buildSelectionPopupScript,
  buildStartDomObserverScript,
  buildStopDomObserverScript,
  buildToggleTranslationsScript,
  buildUnmarkTranslatingScript,
} from '../../../learn/web/guestTranslate'
import type { WebTab } from './WebTabLayer'
import type { PageTranslateProgress } from './webTranslateProgress'

/** Host data needed by the translation mechanism: when a right-click translate command cannot look up an element by wcId, fall back to the current tab */
export interface WebTranslateDeps {
  tabs: WebTab[]
  active: WebTab | null
}

export function useWebTranslate({ tabs, active }: WebTranslateDeps) {
  const [translatingTabId, setTranslatingTabId] = useState<string | null>(null)
  /** Progress of the last whole-page translation per tab: do not clear after dispatch; the left toolbar must keep showing how far it got */
  const [pageProgress, setPageProgress] = useState<Record<string, PageTranslateProgress>>({})
  const [transToast, setTransToast] = useState<string | null>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Each whole-page translate / clear / navigation swaps in a new run; old task callbacks must not overwrite the new state
  const pageRunRef = useRef<Map<string, number>>(new Map())
  const beginRun = (tabId: string): number => {
    const run = (pageRunRef.current.get(tabId) ?? 0) + 1
    pageRunRef.current.set(tabId, run)
    return run
  }
  const isCurrentRun = (tabId: string, run: number): boolean => pageRunRef.current.get(tabId) === run

  const patchPageProgress = (tabId: string, patch: Partial<PageTranslateProgress>): void => {
    setPageProgress((prev) => ({
      ...prev,
      [tabId]: {
        ...(prev[tabId] ?? { tabId, engine: 'fast', phase: 'translating', done: 0, total: 0 }),
        ...patch,
        tabId,
      },
    }))
  }

  const dropPageProgress = (tabId: string): void => {
    setPageProgress((prev) => {
      if (!(tabId in prev)) return prev
      const next = { ...prev }
      delete next[tabId]
      return next
    })
  }

  // Record tabs that have dynamic-content change listening enabled and the translation engine used
  const observingMapRef = useRef<Map<string, { engine: TranslationEngine }>>(new Map())
  const [observingTabIds, setObservingTabIds] = useState<Set<string>>(new Set())

  const showToast = (msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    setTransToast(msg)
    toastTimerRef.current = setTimeout(() => {
      setTransToast(null)
    }, 3500)
  }

  /** Trigger incremental translation when the page DOM changes (scroll loading, SPA navigation, dynamic rendering, etc.) */
  const handleDomMutation = async (tabId: string) => {
    const state = observingMapRef.current.get(tabId)
    if (!state) return
    const wv = webviewOf(tabId)
    if (!wv || !wv.isConnected) return

    const targetLang = getLocale() === 'zh' ? 'zh-CN' : getLocale()
    try {
      const extractRes = (await runGuestScript(wv, buildExtractBlocksScript(targetLang))) as {
        ok?: boolean
        candidates?: Array<{ id: string; text: string }>
      } | null
      const candidates = extractRes?.candidates || []
      if (candidates.length > 0) {
        // Translate whatever appears, dispatched independently and concurrently; no progress tracking needed
        void translateBatch(candidates, state.engine, {
          targetLang,
          onChunkReady: (batch) => {
            if (batch.length > 0) runGuestScript(wv, buildInsertTranslationsScript(batch))
          },
          onFailed: (failedIds) => {
            if (failedIds.length > 0) runGuestScript(wv, buildUnmarkTranslatingScript(failedIds))
          },
        }).catch(() => {})
      }
    } catch {
      // Silent fault tolerance for incremental dynamic translation
    }
  }

  const handlePageTranslate = async (
    tabId: string,
    engine: TranslationEngine,
    options: { silent?: boolean; fallback?: TranslationEngine } = {},
  ) => {
    const wv = webviewOf(tabId)
    if (!wv || !wv.isConnected) return
    const run = beginRun(tabId)
    const current = (): boolean => isCurrentRun(tabId, run)
    const fallback = (): boolean => {
      if (!options.fallback || options.fallback === engine) return false
      // Auto-translate goes through AI first; fall back to instant when AI is unconfigured / the network fails, so auto-translation does not stall on an error
      void handlePageTranslate(tabId, options.fallback, { silent: options.silent })
      return true
    }
    try {
      setTranslatingTabId(tabId)
      patchPageProgress(tabId, { tabId, engine, phase: 'extracting', done: 0, total: 0, error: undefined })
      // If the current page already has leftover translations or state, clear old translations and marks first, so an engine switch or retranslation can scan the whole page completely
      await runGuestScript(wv, buildClearTranslationsScript())

      const targetLang = getLocale() === 'zh' ? 'zh-CN' : getLocale()

      const extractRes = (await runGuestScript(wv, buildExtractBlocksScript(targetLang))) as {
        ok?: boolean
        candidates?: Array<{ id: string; text: string }>
        error?: string
      } | null

      if (!current() || !wv.isConnected) return
      if (!extractRes || !extractRes.ok) {
        const error = extractRes?.error || t('Unknown reason')
        if (fallback()) return
        patchPageProgress(tabId, { phase: 'error', error, done: 0, total: 0 })
        if (!options.silent) showToast(t('Failed to extract page content: {0}', error))
        return
      }

      const candidates = extractRes.candidates || []
      if (candidates.length === 0 && !options.silent) showToast(t('No foreign-language content to translate'))
      patchPageProgress(tabId, {
        phase: candidates.length > 0 ? 'translating' : 'done',
        done: 0,
        total: candidates.length,
      })

      let translation: Promise<unknown> = Promise.resolve()
      if (candidates.length > 0) {
        // Dispatch all translation tasks concurrently at once; mount whichever finishes first. Progress only drives the left-side button and does not block output
        translation = translateBatch(candidates, engine, {
          targetLang,
          onProgress: (done, total) => {
            if (!current()) return
            patchPageProgress(tabId, { done, total, phase: done >= total ? 'done' : 'translating' })
          },
          onChunkReady: (batch) => {
            if (!current()) return
            if (batch.length > 0) {
              runGuestScript(wv, buildInsertTranslationsScript(batch))
            }
          },
          onFailed: (failedIds) => {
            if (!current()) return
            if (failedIds.length > 0) {
              runGuestScript(wv, buildUnmarkTranslatingScript(failedIds))
            }
          },
        })
      }

      // Enable dynamic-content change listening (MutationObserver) automatically; do not wait for the whole batch to finish — attach new content from now on
      await runGuestScript(wv, buildStartDomObserverScript())
      observingMapRef.current.set(tabId, { engine })
      setObservingTabIds(new Set(observingMapRef.current.keys()))

      await translation
      if (!current() || !wv.isConnected) return
      patchPageProgress(tabId, {
        phase: 'done',
        done: candidates.length,
        total: candidates.length,
      })
    } catch (err: unknown) {
      if (!current() || !wv.isConnected) return
      const msg = err instanceof Error ? err.message : String(err)
      if (fallback()) return
      patchPageProgress(tabId, { phase: 'error', error: msg })
      if (!options.silent) showToast(t('Translation failed: {0}', msg))
    } finally {
      if (current()) setTranslatingTabId(null)
    }
  }

  const handleSelectionTranslate = async (
    tabId: string,
    text: string,
    engine: TranslationEngine,
    x?: number,
    y?: number,
  ) => {
    const wv = webviewOf(tabId)
    if (!wv || !wv.isConnected || !text.trim()) return
    try {
      const targetLang = getLocale() === 'zh' ? 'zh-CN' : getLocale()
      const translation = await translateSingle(text, engine, targetLang)
      if (!translation) {
        showToast(t('No translation obtained'))
        return
      }
      const shown = await runGuestScript(
        wv,
        buildSelectionPopupScript({
          original: text,
          translation,
          engine,
          x: x ?? 120,
          y: y ?? 120,
        }),
      )
      if (shown === null) showToast(t('Page not ready; try again later'))
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      showToast(t('Translation failed: {0}', msg))
    }
  }

  const handleToggleTranslate = async (tabId: string) => {
    const wv = webviewOf(tabId)
    if (!wv || !wv.isConnected) return
    const res = await runGuestScript(wv, buildToggleTranslationsScript())
    if (res === null) return
    if (res === 'hidden') {
      showToast(t('Bilingual view hidden'))
    } else {
      showToast(t('Bilingual view restored'))
    }
  }

  const handleClearTranslate = async (tabId: string) => {
    const wv = webviewOf(tabId)
    if (!wv || !wv.isConnected) return
    beginRun(tabId)
    dropPageProgress(tabId)
    setTranslatingTabId((cur) => (cur === tabId ? null : cur))
    observingMapRef.current.delete(tabId)
    setObservingTabIds(new Set(observingMapRef.current.keys()))
    await runGuestScript(wv, buildStopDomObserverScript())
    const count = (await runGuestScript(wv, buildClearTranslationsScript())) as number | null
    if (count === null) return
    showToast(t('Cleared {0} translations and stopped dynamic observer', count || 0))
  }

  const handleToggleObserver = async (tabId: string) => {
    const wv = webviewOf(tabId)
    if (!wv || !wv.isConnected) return
    if (observingMapRef.current.has(tabId)) {
      observingMapRef.current.delete(tabId)
      setObservingTabIds(new Set(observingMapRef.current.keys()))
      await runGuestScript(wv, buildStopDomObserverScript())
      showToast(t('Stopped dynamic content observer'))
    } else {
      observingMapRef.current.set(tabId, { engine: 'fast' })
      setObservingTabIds(new Set(observingMapRef.current.keys()))
      await runGuestScript(wv, buildStartDomObserverScript())
      showToast(t('Started dynamic content observer'))
    }
  }

  /*
      Subscribe to translation commands initiated by the main-process context menu
    */
  useEffect(() => {
    if (!isElectron()) return
    return native().browser.onTranslate((payload: WebTranslatePayload) => {
      const wv = webviewByWcId(payload.wcId) ?? (active ? webviewOf(active.id) : undefined)
      if (!wv) return
      const targetTab = tabs.find((t) => webviewOf(t.id) === wv) ?? active
      if (!targetTab) return

      if (payload.mode === 'toggle') {
        void handleToggleTranslate(targetTab.id)
      } else if (payload.mode === 'clear') {
        void handleClearTranslate(targetTab.id)
      } else if (payload.mode === 'selection' && payload.text) {
        void handleSelectionTranslate(
          targetTab.id,
          payload.text,
          payload.engine ?? 'fast',
          payload.x,
          payload.y,
        )
      } else if (payload.mode === 'page') {
        void handlePageTranslate(targetTab.id, payload.engine ?? 'fast')
      }
    })
  }, [active, tabs])

  /** Tab re-navigation (injected via WebPage's did-start-loading / did-navigate callbacks):
   *  clear that tab's dynamic listening record; the new page's DOM starts being observed afresh */
  const resetObserving = (tid: string) => {
    beginRun(tid)
    dropPageProgress(tid)
    setTranslatingTabId((cur) => (cur === tid ? null : cur))
    observingMapRef.current.delete(tid)
    setObservingTabIds(new Set(observingMapRef.current.keys()))
  }

  return {
    translatingTabId,
    pageProgress,
    transToast,
    observingTabIds,
    showToast,
    handleDomMutation,
    handlePageTranslate,
    handleToggleTranslate,
    handleClearTranslate,
    handleToggleObserver,
    resetObserving,
  }
}
