/**
 * 网页翻译与动态监听机制（拆自 WebTabLayer）：
 * 整页双语翻译、划词翻译、对照开关、译文清除，以及 MutationObserver
 * 动态内容监听（滚动加载 / SPA 跳转后的增量翻译）。「正在翻译」状态与
 * 提示 toast 也在这里；主进程右键菜单发起的翻译指令订阅同样归此。
 * 宿主侧（WebTabLayer）只消费返回的状态与回调。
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

/** 翻译机制需要的宿主数据：右键翻译指令按 wcId 反查不到元素时，兜底落到当前页签 */
export interface WebTranslateDeps {
  tabs: WebTab[]
  active: WebTab | null
}

export function useWebTranslate({ tabs, active }: WebTranslateDeps) {
  const [translatingTabId, setTranslatingTabId] = useState<string | null>(null)
  /** 每个页签最近一次整页翻译的进度：派发完不能清，左侧工具栏要一直能看到做到哪了 */
  const [pageProgress, setPageProgress] = useState<Record<string, PageTranslateProgress>>({})
  const [transToast, setTransToast] = useState<string | null>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // 每次整页翻译 / 清除 / 导航都换一个 run；旧任务的回调不能覆盖新状态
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

  // 记录开启动态内容变动监听的页签及所使用的翻译引擎
  const observingMapRef = useRef<Map<string, { engine: TranslationEngine }>>(new Map())
  const [observingTabIds, setObservingTabIds] = useState<Set<string>>(new Set())

  const showToast = (msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    setTransToast(msg)
    toastTimerRef.current = setTimeout(() => {
      setTransToast(null)
    }, 3500)
  }

  /** 当页面 DOM 发生变动（滚动加载、SPA 跳转、动态渲染等）时触发增量翻译 */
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
        // 出多少，翻多少，独立并发派送，无需统计进度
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
      // 增量动态翻译静默容错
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
      // 自动翻译先走 AI；AI 未配置 / 网络失败时回落极速，不让自动翻译卡死在错误里
      void handlePageTranslate(tabId, options.fallback, { silent: options.silent })
      return true
    }
    try {
      setTranslatingTabId(tabId)
      patchPageProgress(tabId, { tabId, engine, phase: 'extracting', done: 0, total: 0, error: undefined })
      // 若当前页面此前已存在译文或状态残留，先清除旧译文及标记，确保换引擎或重译时能完整扫描整页
      await runGuestScript(wv, buildClearTranslationsScript())

      const targetLang = getLocale() === 'zh' ? 'zh-CN' : getLocale()

      const extractRes = (await runGuestScript(wv, buildExtractBlocksScript(targetLang))) as {
        ok?: boolean
        candidates?: Array<{ id: string; text: string }>
        error?: string
      } | null

      if (!current() || !wv.isConnected) return
      if (!extractRes || !extractRes.ok) {
        const error = extractRes?.error || t('未知原因')
        if (fallback()) return
        patchPageProgress(tabId, { phase: 'error', error, done: 0, total: 0 })
        if (!options.silent) showToast(t('提取网页内容失败：{0}', error))
        return
      }

      const candidates = extractRes.candidates || []
      if (candidates.length === 0 && !options.silent) showToast(t('未检测到需要翻译的外文内容'))
      patchPageProgress(tabId, {
        phase: candidates.length > 0 ? 'translating' : 'done',
        done: 0,
        total: candidates.length,
      })

      let translation: Promise<unknown> = Promise.resolve()
      if (candidates.length > 0) {
        // 全并发立即发出翻译任务，哪个好了就立刻挂载；进度只用来画左侧按钮，不阻塞出译文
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

      // 自动开启动态内容变动监听（MutationObserver）；不要等整批翻译完，新内容从现在就接上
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
      if (!options.silent) showToast(t('翻译失败：{0}', msg))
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
        showToast(t('未能获得译文'))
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
      if (shown === null) showToast(t('页面尚未准备好，请稍后再试'))
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      showToast(t('翻译失败：{0}', msg))
    }
  }

  const handleToggleTranslate = async (tabId: string) => {
    const wv = webviewOf(tabId)
    if (!wv || !wv.isConnected) return
    const res = await runGuestScript(wv, buildToggleTranslationsScript())
    if (res === null) return
    if (res === 'hidden') {
      showToast(t('已隐藏双语对照'))
    } else {
      showToast(t('已恢复显示双语对照'))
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
    showToast(t('已清除 {0} 处译文并停止动态监听', count || 0))
  }

  const handleToggleObserver = async (tabId: string) => {
    const wv = webviewOf(tabId)
    if (!wv || !wv.isConnected) return
    if (observingMapRef.current.has(tabId)) {
      observingMapRef.current.delete(tabId)
      setObservingTabIds(new Set(observingMapRef.current.keys()))
      await runGuestScript(wv, buildStopDomObserverScript())
      showToast(t('已停止动态内容监听'))
    } else {
      observingMapRef.current.set(tabId, { engine: 'fast' })
      setObservingTabIds(new Set(observingMapRef.current.keys()))
      await runGuestScript(wv, buildStartDomObserverScript())
      showToast(t('已开启动态内容监听'))
    }
  }

  /*
    订阅主进程右键菜单发起的翻译指令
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

  /** 页签重新导航（WebPage 的 did-start-loading / did-navigate 回调注入）：
   *  清掉该页签的动态监听记录，新页面的 DOM 要重新开始观察 */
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
