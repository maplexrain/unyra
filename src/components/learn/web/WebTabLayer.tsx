import { useMemo, useState, useEffect, useRef } from 'react'
import type { WebviewTag } from 'electron'
import { Loader2 } from 'lucide-react'
import type { LearnTab, TabRef, WebTabMeta, Annotation } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { buildApplyPureModeScript } from '../../../learn/web/guestPureMode'
import { buildInspectElementPickerScript } from '../../../learn/web/guestInspectPicker'
import { t } from '../../../i18n'
import { webviewOf } from '../../../learn/web/webviewRegistry'
import WebToolbar from './WebAddressBar'
import WebPage, { type BoundWebNode, type WebNodeAutoPatch } from './WebPage'
import { useGuestInputBridge } from './useGuestInputBridge'
import { newSwipeTrack, swipeSteps } from './guestSwipe'
import { stepTab } from '../../../learn/tabs'
import { useWebTranslate } from './useWebTranslate'
import { setWebTranslatePrefs, useWebTranslatePrefs } from '../../../lib/webTranslatePrefs'

/** web 页签：ref 一定是 web 分支（调用方按 kind 过滤过） */
export type WebTab = LearnTab & { ref: Extract<TabRef, { kind: 'web' }> }

/**
 * 内置浏览器的页签层（guest 是 <webview>，主进程侧见 electron/app/webSession）。
 *
 * 为什么是一整层、而不是挂在页签切换的分支里：网页的**会话状态**（滚动、SPA、
 * 前进后退历史）活在 guest 渲染进程里，元素一卸载就没了。所以这一层像常驻预览
 * 一样常挂在格内容区上：切去看文档时整层 visibility 藏起来（guest 照跑、声音照放，
 * 与浏览器的后台页签一致），切回来原地出现。
 *
 * src 只在**挂载那一刻**取一次（useState 冻住），之后一切导航都走 loadURL 或页面
 * 自己点链接——React 重渲染时 src 属性永远不变：变了就等于「重导航」，页面的表单、
 * 滚动会被清空（did-navigate 回写 ref.url 的那一刻就会撞上）。
 *
 * 起始页（ref.url === ''）不挂 webview，只摆提示；地址栏回车把地址定进 ref，
 * WebPage 的 key 随之从 `id:new` 变成 `id`，重挂、此刻才取到真正的 src。
 *
 * 拆分结构：地址栏工具条见 WebAddressBar，单页 webview 宿主见 WebPage，
 * 翻译与动态监听机制见 useWebTranslate，guest 指针事件桥见 useGuestInputBridge。
 */

interface Props {
  tabs: WebTab[]
  activeId: string | null
  /** 页签 id → 活信息（标题/图标/加载态，见 WebTabMeta）；没加载完的页签缺一条 */
  meta: Record<string, WebTabMeta>
  /** 这一格的当前页签不是 web：整层藏起来（但 guest 进程保留） */
  hidden: boolean
  onMeta: (tabId: string, patch: Partial<WebTabMeta>) => void
  /** 把当前地址回写进页签（主框架导航时，重启回到离开时的那一页） */
  onCommitUrl: (tabId: string, url: string) => void
  /** 当前地址收藏了没有（地址栏星标的实虚，见 learn/favorites）；不给就藏起这颗按钮 */
  favoriteOf?: (url: string) => boolean
  /** 星标点击：收藏 / 取消收藏当前地址；extra 是这一页的活标题与站点图标（一并记进收藏） */
  onToggleFavoriteUrl?: (url: string, extra?: { title?: string; icon?: string }) => void
  fileNodes?: NodeRecord<'file'>[]
  /** 网页卡（`kind:'web'`）：和文件卡一样能挂在这枚页签背后，字段也同一套自足口径 */
  webNodes?: NodeRecord<'web'>[]
  /** 按节点回填知识库里的注解（节点 data 只存 id） */
  annotationsOf?: (nodeId: string) => Annotation[]
  /**
   * 把页面自己长出来的东西写回节点（标题 / logo / 截图 / 正文快照 / 纯净阅读配置）。
   * 本地文件卡与网页卡都走这一个口子，各自的写入口按 kind 分流（见 GroupBody）。
   */
  onAutoCache?: (node: BoundWebNode, patch: WebNodeAutoPatch) => void
  pendingJumpsRef?: { current: Map<string, string> }
  /** 未绑定网页页签的「先建节点」入口：标记闸门在同一动作里建卡并返回节点 */
  onEnsureNode?: (tab: WebTab) => Promise<{ nodeId: string } | null>
  /**
   * 点亮某一枚网页页签：网页内容里的「按住右键横向拖」用它换页签（判定见 ./guestSwipe）。
   * 不给就只是不响应这个手势——鼠标事件本身照样会冒泡到宿主。
   */
  onActivateTab?: (tabId: string) => void
}

export default function WebTabLayer({
  tabs,
  activeId,
  meta,
  hidden,
  onMeta,
  onCommitUrl,
  favoriteOf,
  onToggleFavoriteUrl,
  fileNodes,
  webNodes,
  annotationsOf,
  onAutoCache,
  pendingJumpsRef,
  onActivateTab,
  onEnsureNode,
}: Props) {
  // 冷页签虚拟化：至多保活 4 个最近激活的**用户**网页；agent 浏览器页签例外——
  // 它们由 browser.* 在后台读写，切走 / 副栏收起时也必须保持挂载，否则 guest 拿不到
  // 渲染后的布局与样式（Element 尺寸、CSS 计算值都会变成 0 / 空）。保活数量不设上限，
  // 但只对 owner=agent 的那批放开，普通用户页签仍按 4 个封顶。
  const [mountedIds, setMountedIds] = useState<string[]>(() => (activeId ? [activeId] : []))

  useEffect(() => {
    if (!activeId) return
    setMountedIds((prev) => {
      const filtered = prev.filter((id) => id !== activeId && tabs.some((t) => t.id === id))
      return [activeId, ...filtered].slice(0, 4)
    })
  }, [activeId, tabs])

  const active = tabs.find((x) => x.id === activeId) ?? null
  /**
   * 页签 → 背后那张文件卡：`fileNodeId` 是「这枚页签就是节点的那一页」，
   * `cacheNodeId` 是「顺带把正文快照写进这张卡」（右键「生成节点」之后，见 learn/types 的 web 分支）。
   * 工具条的纯净阅读只认前者（见 WebPage 里的 pureNode），这里的 activeFileNode 保持原意。
   */
  const activeFileNode = active?.ref.fileNodeId && fileNodes ? fileNodes.find((f) => f.id === active.ref.fileNodeId) : undefined
  /** 页签背后那张卡：先认 fileNodeId（这枚页签就是节点的页面），再认 cacheNodeId（顺带写缓存的那张） */
  const boundOf = (tab: WebTab): BoundWebNode | undefined => {
    const id = tab.ref.fileNodeId ?? tab.ref.cacheNodeId
    if (!id) return undefined
    const node = fileNodes?.find((f) => f.id === id) ?? webNodes?.find((w) => w.id === id)
    if (!node) return undefined
    return { ...node, annotations: annotationsOf?.(node.id) ?? [] } as BoundWebNode
  }
  const activePureMode = activeFileNode ? (activeFileNode.data.pureMode !== false) : (active ? (meta[active.id]?.pureMode ?? false) : false)
  const activeDomFilter = activeFileNode?.data.domFilter ?? (active ? (meta[active.id]?.domFilter ?? '') : '')
  const activeWhitelist = useMemo(() => {
    if (activeFileNode?.data.whitelist && activeFileNode.data.whitelist.length > 0) return activeFileNode.data.whitelist
    if (active && meta[active.id]?.whitelist && meta[active.id]!.whitelist!.length > 0) return meta[active.id]!.whitelist!
    return activeDomFilter ? [activeDomFilter] : []
  }, [activeFileNode?.data.whitelist, active, meta, activeDomFilter])
  const activeBlacklist = useMemo(() => {
    if (activeFileNode?.data.blacklist) return activeFileNode.data.blacklist
    if (active && meta[active.id]?.blacklist) return meta[active.id]!.blacklist!
    return []
  }, [activeFileNode?.data.blacklist, active, meta])

  const handleTogglePure = () => {
    if (!active) return
    const next = !activePureMode
    if (active.ref.fileNodeId && activeFileNode && onAutoCache) {
      onAutoCache(activeFileNode, { pureMode: next })
    }
    onMeta(active.id, { pureMode: next })
    withActive((wv) => wv.executeJavaScript(buildApplyPureModeScript({ whitelist: activeWhitelist, blacklist: activeBlacklist }, next)))
  }

  const handleUpdateFilterConfig = (nextWhitelist: string[], nextBlacklist: string[]) => {
    if (!active) return
    const patch = {
      whitelist: nextWhitelist,
      blacklist: nextBlacklist,
      domFilter: nextWhitelist.join(', '),
      pureMode: true,
    }
    if (active.ref.fileNodeId && activeFileNode && onAutoCache) {
      onAutoCache(activeFileNode, patch)
    }
    onMeta(active.id, patch)
    withActive((wv) => wv.executeJavaScript(buildApplyPureModeScript({ whitelist: nextWhitelist, blacklist: nextBlacklist }, true)))
  }

  const handleInspectPick = (pickMode: 'whitelist' | 'blacklist' = 'whitelist') => {
    withActive(async (wv) => {
      try {
        const res = (await wv.executeJavaScript(buildInspectElementPickerScript(pickMode))) as
          | { ok: true; selector: string; mode: 'whitelist' | 'blacklist' }
          | { ok: false; cancelled?: boolean }
          | undefined
        if (res && res.ok && typeof res.selector === 'string' && res.selector.trim()) {
          const sel = res.selector.trim()
          if (pickMode === 'blacklist') {
            const next = activeBlacklist.includes(sel) ? activeBlacklist : [...activeBlacklist, sel]
            handleUpdateFilterConfig(activeWhitelist, next)
            showToast(t('已将元素加入黑名单隐藏: {0}', sel))
          } else {
            const next = activeWhitelist.includes(sel) ? activeWhitelist : [...activeWhitelist, sel]
            handleUpdateFilterConfig(next, activeBlacklist)
            showToast(t('已将元素加入白名单显示: {0}', sel))
          }
        }
      } catch (e) {
        console.warn('[web] 元素拾取失败:', e)
      }
    })
  }
  // webview 元素走模块级登记表（learn/web/webviewRegistry）：browser.* 的宿主实现
  // 也从那里拿元素，两层看的是同一份，不用各自维护
  const withActive = (fn: (wv: WebviewTag) => void): void => {
    const wv = active ? webviewOf(active.id) : undefined
    if (wv) fn(wv)
  }

  // 翻译 / 动态监听机制（整页翻译、划词、对照开关、toast），见 useWebTranslate
  const {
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
  } = useWebTranslate({ tabs, active })
  const translatePrefs = useWebTranslatePrefs()
  const autoSeenRef = useRef(new Set<string>())
  const autoReadyRef = useRef<(tabId: string, url: string) => void>(() => {})
  useEffect(() => {
    autoReadyRef.current = (tabId, url) => {
      if (!translatePrefs.auto || !/^https?:/i.test(url)) return
      // agent 自己的浏览页签不自动翻译：页面正文是工具读写的数据源，不能被译文替换。
      if (tabs.some((tab) => tab.id === tabId && tab.ref.owner === 'agent')) return
      const key = tabId + '|' + url
      if (autoSeenRef.current.has(key)) return
      autoSeenRef.current.add(key)
      // 已手动翻译 / 正在监控的页签不自动重来；失败态则允许这次加载重新尝试。
      const progress = pageProgress[tabId]
      if (progress && progress.phase !== 'error') return
      if (observingTabIds.has(tabId)) return
      // 自动触发优先 AI；AI 未配置或网络失败时 useWebTranslate 会回落极速翻译。
      void handlePageTranslate(tabId, 'ai', { silent: true, fallback: 'fast' })
    }
  }, [translatePrefs.auto, tabs, pageProgress, observingTabIds, handlePageTranslate])
  const resetObservingAndAuto = (tid: string) => {
    for (const key of autoSeenRef.current) {
      if (key.startsWith(tid + '|')) autoSeenRef.current.delete(key)
    }
    resetObserving(tid)
  }
  // guest 指针事件桥（guestPreload 上报 → 主进程转发 → 合成 PointerEvent），见 useGuestInputBridge；
  // 同一条事件流在这里直接喂给「右键横划换页签」的台账（见 guestSwipe）
  const swipeRef = useRef(newSwipeTrack())
  const swipeTargets = useRef({ tabs, activeId, onActivateTab })
  // 写 ref 放在 effect 里（不在渲染期写）：手势回调读的永远是最新一次渲染的这份
  useEffect(() => {
    swipeTargets.current = { tabs, activeId, onActivateTab }
  })
  useGuestInputBridge((p) => {
    const steps = swipeSteps(swipeRef.current, p)
    if (!steps) return
    const { tabs: list, activeId: from, onActivateTab: activate } = swipeTargets.current
    if (!activate || list.length < 2) return
    // 一次可能走了好几步（拖得远）：从当前页签沿栏连续走到位，再一口气点亮
    let target: string | null = from
    for (let i = 0; i < Math.abs(steps); i++) {
      const next = stepTab(list, target, steps > 0 ? 1 : -1)
      if (!next) return
      target = next
    }
    if (target && target !== from) activate(target)
  })

  return (
    <div
      data-doc-right=""
      className="flex flex-col bg-card"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 10,
        visibility: hidden ? 'hidden' : 'visible',
        pointerEvents: hidden ? 'none' : 'auto',
      }}
    >
      {active && (
        <WebToolbar
          tab={active}
          m={meta[active.id]}
          onBack={() => withActive((wv) => wv.goBack())}
          onForward={() => withActive((wv) => wv.goForward())}
          onReload={() => withActive((wv) => wv.reload())}
          onStop={() => withActive((wv) => wv.stop())}
          onAddress={(url) => {
            if (!active.ref.url) onCommitUrl(active.id, url)
            else withActive((wv) => wv.loadURL(url))
          }}
          favorited={favoriteOf ? favoriteOf(meta[active.id]?.url ?? active.ref.url) : false}
          onToggleFavorite={() => {
            const url = meta[active.id]?.url ?? active.ref.url
            if (url && onToggleFavoriteUrl) {
              onToggleFavoriteUrl(url, { title: meta[active.id]?.title, icon: meta[active.id]?.favicon })
            }
          }}
          translating={translatingTabId === active.id}
          isObserving={observingTabIds.has(active.id)}
          onTranslatePage={(engine) => void handlePageTranslate(active.id, engine)}
          onToggleTranslate={() => void handleToggleTranslate(active.id)}
          onClearTranslate={() => void handleClearTranslate(active.id)}
          onToggleObserver={() => void handleToggleObserver(active.id)}
          pureMode={activePureMode}
          domFilter={activeDomFilter}
          whitelist={activeWhitelist}
          blacklist={activeBlacklist}
          onTogglePureMode={handleTogglePure}
          onUpdateFilterConfig={handleUpdateFilterConfig}
          onInspectPick={handleInspectPick}
        />
      )}
      <div className="relative min-h-0 flex-1">
        {tabs.map((tab) => {
          const isMounted =
            tab.ref.owner === 'agent' || tab.id === activeId || mountedIds.includes(tab.id)
          if (!isMounted) return null
          return (
            <WebPage
              key={tab.id + (tab.ref.url ? '' : ':new')}
              tab={tab}
              active={!hidden && tab.id === activeId}
              m={meta[tab.id]}
              onMeta={onMeta}
              onCommitUrl={onCommitUrl}
              boundNode={boundOf(tab)}
              onAutoCache={onAutoCache}
              onEnsureNode={onEnsureNode ? () => onEnsureNode(tab) : undefined}
              pendingJumpsRef={pendingJumpsRef}
              onDomMutation={handleDomMutation}
              onPageReady={(id, url) => autoReadyRef.current(id, url)}
              onNavigateReset={resetObservingAndAuto}
              translation={{
                progress: pageProgress[tab.id] ?? null,
                isObserving: observingTabIds.has(tab.id),
                autoEnabled: translatePrefs.auto,
                onToggleAuto: () => setWebTranslatePrefs({ auto: !translatePrefs.auto }),
                onTranslate: (engine) => void handlePageTranslate(tab.id, engine),
                onClear: () => void handleClearTranslate(tab.id),
              }}
            />
          )
        })}
      </div>

      {transToast && (
        <div className="pointer-events-none absolute bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line-strong/60 bg-card/95 px-4 py-1.5 text-[12px] font-medium text-ink shadow-[0_8px_20px_rgba(0,0,0,0.12)] backdrop-blur">
          {translatingTabId && <Loader2 size={13} className="animate-spin text-seal" />}
          <span>{transToast}</span>
        </div>
      )}
    </div>
  )
}
