/**
 * 一枚网页页签（拆自 WebTabLayer 的「一枚网页页签」一节）：
 * 常驻挂载的 <webview> 宿主——src 只在挂载那一刻取一次（见 WebTabLayer 文件头）；
 * did-* / page-* 事件桥把加载态、地址、标题、图标回写进页签活信息，
 * 并把元素登记进模块级 webviewRegistry 供宿主侧（browser.* 实现等）取用。
 */
import { useEffect, useRef, useState } from 'react'
import type { WebviewTag } from 'electron'
import type { WebTabMeta } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import type { WebTab } from './WebTabLayer'
import { buildApplyPureModeScript } from '../../../learn/web/guestPureMode'
import { buildJumpToElementScript } from '../../../learn/web/guestJump'
import { buildWebSnapshotScript } from '../../../learn/web/guestSnapshot'
import { grabIcon, grabPageShot } from '../../../learn/web/webShot'
import { recordWebHistory, updateWebHistoryMeta } from '../../../learn/web/webHistory'
import { t } from '../../../i18n'
import { native } from '../../../lib/native'
import { registerWebview } from '../../../learn/web/webviewRegistry'
import {
  registerAgentWebGuest,
  unregisterAgentWebGuest,
} from '../../../learn/web/agentWebTabs'
import { agentWebPartition, isSafeAgentBrowserScope } from '../../../../shared/agentWebScope'
import BlankWebPage from './BlankWebPage'
import CachedSnapshotView from './CachedSnapshotView'
import { useWebMarks } from './useWebMarks'
import { deactivateWebTab, emitPageReady, paintScriptFor, registerWebTab, repaintPlugins, setActiveWebTab, unregisterWebTab, updateWebTab } from '../../../lib/pluginPage'
import { PluginSurfacePanels } from '../../plugins/PluginSurfacePanels'
import type { Annotation } from '../../../learn/types'
import type { WebAnnotSpec } from '../../../../shared/webMarks'
import type { WebTranslateRail } from './webTranslateProgress'

/**
 * allowpopups 必须落**字符串**：@types/react 把它声明成 boolean，但 React 运行时对
 * 非自定义未知元素的布尔属性「只警告、不写 DOM」——属性没上元素，webview 就封死
 * 弹窗通道，target=_blank 的链接（Bing/百度的搜索结果全是）点击一律无效。
 */
const ALLOW_POPUPS = 'true' as unknown as boolean

/** 挂在页签上的那张卡：本地文件卡或网页卡；annotations 是知识库回填的渲染副本 */
export type BoundWebNode = (NodeRecord<'file'> | NodeRecord<'web'>) & {
  annotations?: Annotation[]
}

/** 页面自己长出来、要写回节点的东西（title / logo / 截图 / 正文快照） */
export interface WebNodeAutoPatch {
  title?: string
  pureMode?: boolean
  whitelist?: string[]
  blacklist?: string[]
  domFilter?: string
  cachedContent?: string
  cachedAt?: number
  icon?: string
  shot?: string
  /** 截图高 / 宽：拓扑卡按它完整展开，不再固定裁一条 */
  shotAspect?: number
  shotAt?: number
  /** 页内标注整批替换（与文档页同一套 Annotation 口径，见 useWebMarks） */
  annotations?: Annotation[]
}

export default function WebPage({
  tab,
  active,
  m,
  onMeta,
  onCommitUrl,
  boundNode,
  onAutoCache,
  pendingJumpsRef,
  onDomMutation,
  onNavigateReset,
  onPageReady,
  translation,
  onEnsureNode,
}: {
  tab: WebTab
  active: boolean
  m: WebTabMeta | undefined
  onMeta: (tabId: string, patch: Partial<WebTabMeta>) => void
  onCommitUrl: (tabId: string, url: string) => void
  boundNode?: BoundWebNode
  onAutoCache?: (node: BoundWebNode, patch: WebNodeAutoPatch) => void
  pendingJumpsRef?: { current: Map<string, string> }
  onDomMutation?: (tabId: string) => void
  onNavigateReset?: (tabId: string) => void
  /** 主框架首次/重新加载完：自动整页翻译在这里触发（见 WebTabLayer） */
  onPageReady?: (tabId: string, url: string) => void
  /** 左侧工具栏里的整页翻译实时进度（按页签由 WebTabLayer 传下来） */
  translation?: WebTranslateRail
  /** 这枚页签未绑定节点时的「先建节点」入口（标记闸门用） */
  onEnsureNode?: () => Promise<{ nodeId: string } | null>
}) {
  // 挂载那一刻的地址，之后永远不变（见文件头的说明）；起始页还没有地址
  const [src] = useState(tab.ref.url)
  const wvRef = useRef<WebviewTag | null>(null)
  const id = tab.id
  /**
   * 事件回调要读的「此刻这张卡」：boundNode 会随 store 变（每次回写都换一份），
   * 但监听器是在挂载时一次装好的——所以要一个 ref 跟着走，不能让它进依赖
   * （进了依赖就会每次 store 更新都重装一遍监听）。
   */
  const boundNodeRef = useRef(boundNode)
  useEffect(() => {
    boundNodeRef.current = boundNode
  }, [boundNode])
  /** 回写函数同理：GroupBody 每次 render 都给一个新的箭头函数 */
  const autoCacheRef = useRef(onAutoCache)
  useEffect(() => {
    autoCacheRef.current = onAutoCache
  }, [onAutoCache])
  /** 页面 ready 回调同理：不放进事件监听依赖，避免每次 render 重装 did-stop-loading */
  const pageReadyRef = useRef(onPageReady)
  useEffect(() => {
    pageReadyRef.current = onPageReady
  }, [onPageReady])

  /*
   * 页内标注（划词浮层「了解 / 注解 / 标记」）：主进程把浮层点击连同锚点推回来，
   * 这里认出自己这只 guest，写进网页卡再就地画出来（见 useWebMarks）。
   * 只有网页卡存得下标注——文件卡的字段口径里没有这一项。
   */
  const webAnnotOverlay = useWebMarks({
    tabId: tab.id,
    webview: () => wvRef.current,
    node: () => boundNodeRef.current,
    patch: (node, annotations) => autoCacheRef.current?.(node, { annotations }),
    ...(onEnsureNode ? { ensureNode: onEnsureNode } : {}),
    translation,
  })
  /*
   * 插件层：把这只页签登记进 pluginPage（插件 API unyra.page 看得见的东西）。
   * 画法由这里提供——插件只交出「锚点 + 卡片」，注入脚本仍由宿主统一拼（shared/webMarks），
   * 与内置标注共用同一份 DOM 包装逻辑，只是各占一层。
   */
  useEffect(() => {
    registerWebTab(id, {
      wcId: 0,
      url: m?.url || tab.ref.url || '',
      title: m?.title || '',
      paint: (owner: string, specs: WebAnnotSpec[]) => {
        const el = wvRef.current
        if (!el) return
        try {
          const run = el.executeJavaScript(
            paintScriptFor(owner, specs, document.documentElement.classList.contains('dark')),
          ) as Promise<unknown> | undefined
          if (run && typeof run.catch === 'function') void run.catch(() => {})
        } catch {
          // 未附着 / 已销毁：等 dom-ready 的 repaint
        }
      },
    })
    return () => unregisterWebTab(id)
    // 只在页签身份变化时重新登记；地址/标题由事件里 updateWebTab 增量更新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  useEffect(() => {
    if (active) {
      setActiveWebTab(id)
      // 切回这枚页签：插件层可能在这期间被别处改过（例如浮窗里标了已学），补一次
      repaintPlugins(id)
    } else {
      deactivateWebTab(id)
    }
  }, [active, id])
  /**
   * 三个截图时机（首次加载渲染后 / 切出这枚网页页签 / 关掉它之前）共用的那一个动作：
   * 由下面的主 effect 装配（只有它手里有 webview 与 wcId），另两个时机通过这个 ref 触发。
   */
  const shotRef = useRef<(() => void) | null>(null)
  /** 上一次已经抓过字节的 favicon 地址：同一张图不重复抓（页面会一直报同一个图标） */
  const iconSrcRef = useRef<string | null>(null)
  /**
   * 这枚页签的会话分区：普通网页用内置浏览器 profile；agent 浏览器页签用自己的
   * `persist:agent-{agentId}`。作用域不合法就落一个孤立的 orphan 分区，**绝不回落到
   * persist:web**——否则 agent 的登录态会漏进用户浏览器。主进程侧同一套白名单见
   * electron/app/webSession 的 will-attach-webview。
   */
  const partition =
    tab.ref.owner === 'agent'
      ? tab.ref.agentId && isSafeAgentBrowserScope(tab.ref.agentId)
        ? agentWebPartition(tab.ref.agentId)
        : 'persist:agent-orphan'
      : 'persist:web'

  useEffect(() => {
    const wv = wvRef.current
    if (!src || !wv) return
    const navState = (): Partial<WebTabMeta> => {
      try {
        return { canBack: wv.canGoBack(), canFwd: wv.canGoForward() }
      } catch {
        return {}
      }
    }
    /*
     * 页面快照：整视口截一张，压成低画质 JPEG 写进网页卡（覆盖上一张）。
     * 只有网页卡要这个（文件卡有自己的缩略图），所以这里卡类型不对就直接跳过。
     * 后台 / 隐藏的 webview 也能截（主进程走 CDP 出帧），因此切出和关闭前那两次同样有效。
     */
    const takeShot = (): void => {
      const node = boundNodeRef.current
      if (!node || node.kind !== 'web') return
      const write = autoCacheRef.current
      if (!write) return
      let wcId = 0
      try {
        wcId = typeof wv.getWebContentsId === 'function' ? wv.getWebContentsId() : 0
      } catch {
        wcId = 0
      }
      if (!wcId) return
      void grabPageShot(() => native().web.capture(wcId)).then((shot) => {
        if (!shot) return
        // 这一轮等待期间页签可能已经换了卡：按 id 复核一次再写
        const now = boundNodeRef.current
        if (!now || now.id !== node.id) return
        autoCacheRef.current?.(now, { shot: shot.dataUrl, shotAspect: shot.aspect, shotAt: Date.now() })
      })
    }
    shotRef.current = takeShot
    const onStart = (): void => {
      onNavigateReset?.(id)
      onMeta(id, { loading: true, error: null })
    }
    const onStopLoad = (): void => {
      onMeta(id, { loading: false, ...navState() })

      // 1. 纯净模式与 DOM 过滤（黑白名单）
      const node = boundNodeRef.current
      /*
       * 只有「这枚页签就是节点的那一页」（ref.fileNodeId）才由节点数据决定纯净阅读与黑白名单；
       * 只是顺带把快照写进某张卡的普通页签（ref.cacheNodeId）保持页签自己的活配置——
       * 否则右键生成一个节点，正看着的页面会突然被套上一遍过滤。
       */
      const pureNode = tab.ref.fileNodeId && node?.kind === 'file' ? node : undefined
      const pureEnabled = pureNode ? (pureNode.data.pureMode !== false) : (m?.pureMode ?? false)
      const whitelist = pureNode?.data.whitelist ?? m?.whitelist ?? (pureNode?.data.domFilter ? [pureNode.data.domFilter] : (m?.domFilter ? [m.domFilter] : []))
      const blacklist = pureNode?.data.blacklist ?? m?.blacklist ?? []
      if (pureEnabled) {
        void wv.executeJavaScript(buildApplyPureModeScript({ whitelist, blacklist }, true))
      }

      /*
       * 2. 网页内容自动缓存至节点（节点自足：断网 / 站点失效时还能看这一段）。
       *    只写**变了**的那一份：每次加载都回写同一段正文，等于让整份 store 白落盘一次。
       */
      if (node && onAutoCache) {
        void wv.executeJavaScript(buildWebSnapshotScript()).then((res) => {
          const text = typeof res === 'string' ? res.trim() : ''
          if (!text || text === boundNodeRef.current?.data.cachedContent) return
          autoCacheRef.current?.(node, { cachedContent: text, cachedAt: Date.now() })
        }).catch(() => {})
      }

      // 3. 首次（以及每次重新加载）渲染完：留下这一屏的快照
      takeShot()

      // 3.5 插件层重画：内置标注由 useWebMarks 自己挂 dom-ready，插件层要在这里补
      try {
        repaintPlugins(id)
      } catch {
        // 注入失败不影响页面本身
      }
      // 3.6 再告诉插件「这一页可以画了」：宿主内存里的层不跨重启，插件得按词表回填
      emitPageReady(id)

      // 3.7 自动整页翻译：只报一次主框架加载完成，具体去重 / 静默 / AI 回落由上层决定
      let readyUrl = ''
      try {
        readyUrl = wv.getURL()
      } catch {
        readyUrl = ''
      }
      pageReadyRef.current?.(id, readyUrl)

      // 4. 超链接元素选择器跳转
      const pendingSel = pendingJumpsRef?.current?.get(id)
      if (pendingSel && pendingJumpsRef?.current) {
        pendingJumpsRef.current.delete(id)
        void wv.executeJavaScript(buildJumpToElementScript(pendingSel))
      }
    }
    const onNavigate = (e: Event): void => {
      onNavigateReset?.(id)
      const url = (e as unknown as { url?: string }).url ?? ''
      onMeta(id, { url, loading: false, error: null, ...navState() })
      updateWebTab(id, { url })
      // 主框架地址回写进页签（重启回到离开时的那一页）；页内跳转（hash）只改活信息
      if (/^https?:/i.test(url)) {
        onCommitUrl(id, url)
        recordWebHistory(url)
      }
    }
    const onNavigateInPage = (e: Event): void => {
      const url = (e as unknown as { url?: string }).url
      onMeta(id, { ...(url ? { url } : {}), ...navState() })
      if (url) updateWebTab(id, { url })
    }
    const onTitle = (e: Event): void => {
      const title = (e as unknown as { title?: string }).title
      if (title) {
        onMeta(id, { title })
        updateWebTab(id, { title })
        const currentUrl = m?.url || tab.ref.url
        if (currentUrl) updateWebHistoryMeta(currentUrl, { title })
        if (boundNode && !boundNode.data.titleCustomized) {
          autoCacheRef.current?.(boundNode, { title })
        }
      }
    }
    const onFavicon = (e: Event): void => {
      const favicon = (e as unknown as { favicons?: string[] }).favicons?.[0]
      if (favicon) {
        onMeta(id, { favicon })
        const currentUrl = m?.url || tab.ref.url
        if (currentUrl) updateWebHistoryMeta(currentUrl, { favicon })
        /*
         * logo 要进节点（卡面标题前面那个小图标），所以得把字节抓回来存成 data URL：
         * 只存地址的话，断网 / 站点换图 / 分享给别人都会变成空白方块。
         */
        const node = boundNodeRef.current
        if (node && node.kind === 'web' && iconSrcRef.current !== favicon) {
          iconSrcRef.current = favicon
          void grabIcon(favicon, (u) => native().web.fetchBinary(u)).then((icon) => {
            if (!icon) return
            const now = boundNodeRef.current
            if (!now || now.id !== node.id) return
            autoCacheRef.current?.(now, { icon })
          })
        }
      }
    }
    const onFail = (e: Event): void => {
      const d = e as unknown as { errorCode?: number; errorDescription?: string; isMainFrame?: boolean }
      // -3 是「被打断」（换地址、停加载），子框架加载失败也犯不着打扰
      if (d.errorCode === -3 || d.isMainFrame === false) return
      onMeta(id, { loading: false, error: d.errorDescription || t('无法打开这个地址') })
    }
    const onGone = (): void => onMeta(id, { loading: false, error: t('这个页面崩溃了') })
    /*
     * guest 附着后把 WebContents id 登记到 agent 页签表：主进程推 target=_blank 时
     * 只带回 wcId，渲染层据此认出“这是哪只 agent 的哪枚页签”，把新页签接回同一作用域。
     * 非 agent 页签不登记（普通网页有自己的 openWebTab 路径）。
     */
    let guestWcId: number | null = null
    const onAttach = (): void => {
      try {
        const next = typeof wv.getWebContentsId === 'function' ? wv.getWebContentsId() : 0
        if (!next || next === guestWcId) return
        if (guestWcId) unregisterAgentWebGuest(guestWcId)
        guestWcId = next
        updateWebTab(id, { wcId: next })
        const ref = tab.ref
        if (ref.owner === 'agent' && ref.agentId) {
          registerAgentWebGuest(next, { agentId: ref.agentId, tabId: id })
        }
      } catch {
        // 还没附着 / 已销毁：下一个事件再登记
      }
    }
    const onDestroyed = (): void => {
      if (guestWcId) unregisterAgentWebGuest(guestWcId)
      guestWcId = null
    }
    // 网页全屏（视频那一类）：webview 元素自己顶满窗口
    const onEnterFs = (): void => {
      wv.style.position = 'fixed'
      wv.style.inset = '0'
      wv.style.zIndex = '60'
      wv.style.width = '100vw'
      wv.style.height = '100vh'
    }
    const onLeaveFs = (): void => {
      wv.style.position = ''
      wv.style.inset = ''
      wv.style.zIndex = ''
      wv.style.width = '100%'
      wv.style.height = '100%'
      wv.style.display = 'flex'
    }

    // 监听 guest 页面内 MutationObserver 上报的动态 DOM 变化
    const onConsole = (e: Event): void => {
      const d = e as unknown as { message?: string }
      if (typeof d?.message === 'string' && d.message.includes('__UNYRA_PAGE_MUTATION__')) {
        onDomMutation?.(id)
      }
    }

    wv.addEventListener('did-attach', onAttach)
    wv.addEventListener('destroyed', onDestroyed)
    wv.addEventListener('did-start-loading', onStart)
    wv.addEventListener('did-stop-loading', onStopLoad)
    wv.addEventListener('did-navigate', onNavigate)
    wv.addEventListener('did-navigate-in-page', onNavigateInPage)
    wv.addEventListener('page-title-updated', onTitle)
    wv.addEventListener('page-favicon-updated', onFavicon)
    wv.addEventListener('did-fail-load', onFail)
    wv.addEventListener('render-process-gone', onGone)
    wv.addEventListener('enter-html-full-screen', onEnterFs)
    wv.addEventListener('leave-html-full-screen', onLeaveFs)
    wv.addEventListener('console-message', onConsole)
    return () => {
      if (guestWcId) unregisterAgentWebGuest(guestWcId)
      wv.removeEventListener('did-attach', onAttach)
      wv.removeEventListener('destroyed', onDestroyed)
      wv.removeEventListener('did-start-loading', onStart)
      wv.removeEventListener('did-stop-loading', onStopLoad)
      wv.removeEventListener('did-navigate', onNavigate)
      wv.removeEventListener('did-navigate-in-page', onNavigateInPage)
      wv.removeEventListener('page-title-updated', onTitle)
      wv.removeEventListener('page-favicon-updated', onFavicon)
      wv.removeEventListener('did-fail-load', onFail)
      wv.removeEventListener('render-process-gone', onGone)
      wv.removeEventListener('enter-html-full-screen', onEnterFs)
      wv.removeEventListener('leave-html-full-screen', onLeaveFs)
      wv.removeEventListener('console-message', onConsole)
    }
  }, [src, id, onMeta, onCommitUrl, onDomMutation, onNavigateReset])

  /*
   * 另外两个截图时机。页签是常驻挂载的（切走只藏不卸），所以「切出」能稳定命中；
   * 「关闭前」是组件卸载，best-effort——webview 可能已经先一步拆了，截不到就算了，
   * 反正打开时和切出时那两张已经在了。
   */
  const wasActiveRef = useRef(active)
  useEffect(() => {
    if (wasActiveRef.current && !active) shotRef.current?.()
    wasActiveRef.current = active
  }, [active])
  useEffect(() => () => shotRef.current?.(), [])

  const shellStyle = {
    position: 'absolute' as const,
    inset: 0,
    visibility: active ? ('visible' as const) : ('hidden' as const),
    pointerEvents: active ? ('auto' as const) : ('none' as const),
  }

  if (!src) {
    if (!active) return null
    return (
      <div
        data-web-tab-id={id}
        data-web-owner={tab.ref.owner ?? 'user'}
        style={shellStyle}
        className="h-full w-full overflow-y-auto bg-card"
      >
        <BlankWebPage onOpenUrl={(targetUrl) => onCommitUrl(id, targetUrl)} />
      </div>
    )
  }
  return (
    <div
      data-web-tab-id={id}
      data-web-owner={tab.ref.owner ?? 'user'}
      style={shellStyle}
      className="flex"
    >
      {/* 竖工具栏是页面布局的一列，占住 40px；不能浮在网页上遮挡正文 */}
      {webAnnotOverlay}
      <div className="relative h-full min-h-0 min-w-0 flex-1">
        <webview
          ref={(el) => {
            wvRef.current = (el as WebviewTag | null) ?? null
            registerWebview(id, (el as WebviewTag | null) ?? null)
          }}
          src={src}
          partition={partition}
          allowpopups={ALLOW_POPUPS}
          style={{ display: 'flex', width: '100%', height: '100%' }}
        />
        {/* 插件浮层：页签右上角；只画当前可见的那一枚，避免隐藏页签里也有同一条面板 */}
        {active && <PluginSurfacePanels surface="web" />}
        {m?.error &&
          (boundNode?.data.cachedContent ? (
            /*
             * 打不开就用节点上那份缓存：网页会失效（站点下线、域名过期、断网、要登录），
             * 但「这张卡在拓扑图里是讲什么的」不该跟着一起失效——缓存跟着节点数据走，
             * 分享给别人也还是这一段。
             */
            <CachedSnapshotView
              error={m.error}
              url={m.url || tab.ref.url}
              content={boundNode.data.cachedContent}
              cachedAt={boundNode.data.cachedAt}
              onRetry={() => wvRef.current?.reload()}
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-card/95">
              <p className="max-w-[70%] break-all text-center text-[12.5px] text-ink-soft">{m.error}</p>
              <button
                type="button"
                onClick={() => wvRef.current?.reload()}
                className="rounded-md border border-line px-3 py-1 text-[12px] text-ink transition hover:bg-line/50"
              >
                {t('重试')}
              </button>
            </div>
          ))}
      </div>
    </div>
  )
}
