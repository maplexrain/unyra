/**
 * 页签右键「生成节点」的宿主实现：落库（见 learn/web/webNode）+ 当场补一份正文快照 + 开拓扑浮层聚焦。
 *
 * 为什么还要「当场补快照」：WebPage 只在 `did-stop-loading` 时写缓存，而用户点这一项时页面
 * 早就加载完了——不再有事件，节点就会是一张没内容的卡。于是这里直接问一次还活着的
 * guest 元素（registry 里的那张表）要一段正文。
 *
 * 拿不到 guest（页签被冷存卸载了 / 页面还没加载完）就什么都不写：等下一次加载成功，
 * WebPage 自己会把缓存补上（页签已经接到这张卡上了，见 cacheNodeId）。
 */
import { useCallback, useEffect } from 'react'
import type { LearnStore, LearnTab } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { updateWebNode } from '../../../learn/v4/view'
import { findTab } from '../../../learn/groups/focus'
import { tabTitle } from '../../../learn/tabs'
import { makeWebNode } from '../../../learn/web/webNode'
import { buildWebSnapshotScript } from '../../../learn/web/guestSnapshot'
import { buildPageIdentityScript } from '../../../learn/web/webIdentity'
import { grabIcon, grabPageShot } from '../../../learn/web/webShot'
import { tabIdByWcId, webviewOf } from '../../../learn/web/webviewRegistry'
import { isElectron, native } from '../../../lib/native'
import { requestStructFocus } from './structFocusStore'
import { t } from '../../../i18n'

export interface WebNodeDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  /** 打开节点宇宙浮层（聚焦由 structFocusStore 交给浮层自己接） */
  openOverlay: (goalId: string) => void
}

export function useWebNodeFromTab({ getLatest, set, onToast, openOverlay }: WebNodeDeps) {
  /**
   * 问还活着的 guest 要四样东西写进这张卡：标题、站点 logo、一段正文（断网兜底）与一张
   * 页面快照（卡面）。内容没变就不写，免得白落盘。
   *
   * 为什么建卡时要自己问一遍标题与 logo：WebPage 只在事件到达时回写，而用户点这一项时
   * 页面早就加载完了——`page-title-updated` / `page-favicon-updated` 不会再发，卡上于是
   * 只剩建卡兜底的域名，标题前也没有小图标。截图与正文同理。
   */
  const captureNow = useCallback(
    (tabId: string, nodeId: string) => {
      const wv = webviewOf(tabId)
      if (!wv) return
      const write = (patch: {
        title?: string
        icon?: string
        cachedContent?: string
        cachedAt?: number
        shot?: string
        shotAspect?: number
        shotAt?: number
      }) => {
        const s = getLatest()
        const rec = s.nodes[nodeId]
        if (!rec || rec.kind !== 'web') return
        // NodeRecord 的联合不是判别式（kind 与 data 分在两个位置），这里按 web 取 data
        const web = (rec as NodeRecord<'web'>).data
        // 只写真的变了的：不改写用户自己起的名字，也不为同一段内容白落盘一次
        const next = { ...patch }
        if (next.title !== undefined) {
          if (web.titleCustomized === true || !next.title.trim() || next.title === rec.title) delete next.title
        }
        if (next.icon !== undefined && next.icon === web.icon) delete next.icon
        if (next.cachedContent !== undefined && next.cachedContent === web.cachedContent) delete next.cachedContent
        if (next.shot !== undefined && next.shot === web.shot) delete next.shot
        if (next.shotAspect !== undefined && next.shotAspect === web.shotAspect) delete next.shotAspect
        if (!Object.keys(next).length) return
        const r = updateWebNode(s, nodeId, next)
        if (!('error' in r)) set(r.store)
      }
      // 1. 身份：标题 + 站点 logo
      try {
        void wv
          .executeJavaScript(buildPageIdentityScript())
          .then((raw) => {
            const id = raw as { title?: unknown; icon?: unknown } | undefined
            const title = typeof id?.title === 'string' ? id.title.trim() : ''
            const iconUrl = typeof id?.icon === 'string' ? id.icon.trim() : ''
            if (title) write({ title })
            if (iconUrl) {
              void grabIcon(iconUrl, (u) => native().web.fetchBinary(u)).then((icon) => {
                if (icon) write({ icon })
              })
            }
          })
          .catch(() => {})
      } catch {
        // guest 已经不在（正好被关掉 / 崩了）：标题与 logo 留给下一次加载时的事件
      }
      // 2. 正文快照
      try {
        void wv
          .executeJavaScript(buildWebSnapshotScript())
          .then((res) => {
            const text = typeof res === 'string' ? res.trim() : ''
            if (text) write({ cachedContent: text, cachedAt: Date.now() })
          })
          .catch(() => {})
      } catch {
        // guest 已经不在（正好被关掉 / 崩了）：不写，下一次加载成功再补
      }
      // 3. 页面快照
      try {
        const wcId = typeof wv.getWebContentsId === 'function' ? wv.getWebContentsId() : 0
        if (wcId) {
          void grabPageShot(() => native().web.capture(wcId)).then((shot) => {
            if (shot) write({ shot: shot.dataUrl, shotAspect: shot.aspect, shotAt: Date.now() })
          })
        }
      } catch {
        // 同上：截不到就算了，打开这一页时会补上
      }
    },
    [getLatest, set],
  )

  const make = useCallback(
    (
      tab: LearnTab,
      title: string,
      opts?: { quiet?: boolean },
    ): { nodeId: string; goalId: string; node: NodeRecord<'web'> } | null => {
      if (tab.ref.kind !== 'web') return null
      const before = getLatest()
      /*
       * 标题优先取页面自己的（`getTitle` 是 webview 的同步读口）：调用方算出来的那个
       * 是「页面标题还不知道时的兜底」（域名），而卡面要显示的是网页标题。
       * 读不到（guest 没挂上 / 还没加载完）才用兜底，之后 captureNow 还会再补一次。
       */
      let liveTitle = ''
      try {
        liveTitle = webviewOf(tab.id)?.getTitle()?.trim() ?? ''
      } catch {
        // guest 已经不在：按兜底来
      }
      const r = makeWebNode(before, { tab: { id: tab.id, ref: tab.ref }, title: liveTitle || title })
      if (!r.ok) {
        onToast(t(r.error))
        return null
      }
      // 什么都没变（已经是节点的那一页）就不写 store：免得白落盘一次
      if (r.store !== before) set(r.store)
      captureNow(tab.id, r.nodeId)
      const name = r.store.nodes[r.nodeId]?.title ?? title
      onToast(r.created ? t('已把「{0}」放进节点宇宙', name) : t('这一页已经是节点「{0}」', name))
      // quiet：从「未绑定先建节点」的标记闸门进来。用户正要在这页上划，不能抢着弹浮层
      if (!opts?.quiet) openOverlay(r.goalId)
      requestStructFocus(r.goalId, r.nodeId)
      return { nodeId: r.nodeId, goalId: r.goalId, node: r.store.nodes[r.nodeId] as NodeRecord<'web'> }
    },
    [getLatest, set, onToast, openOverlay, captureNow],
  )

  /*
   * 页面里的右键菜单也有「生成节点」（菜单注入在 guest 页面里自绘，
   * 见 electron/app/webSession/guestMenu）：动作只带 wcId 回来，这里反查页签再落卡，
   * 与页签右键走同一条 make——两条入口建出来的卡一模一样。
   */
  useEffect(() => {
    if (!isElectron()) return
    return native().browser.onPageMakeNode((wcId) => {
      const tabId = tabIdByWcId(wcId)
      if (!tabId) return
      const store = getLatest()
      const tab = findTab(store.docArea, tabId)
      if (!tab) return
      make(tab, tabTitle(tab.ref, (id) => store.nodes[id]?.title, undefined, undefined, (gid) => store.goals.find((g) => g.id === gid)?.title))
    })
  }, [getLatest, make])

  return make
}
