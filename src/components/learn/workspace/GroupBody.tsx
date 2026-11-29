import { ExternalLink, Globe, Maximize2, Minimize2 } from 'lucide-react'
import type { LearnTab } from '../../../learn/types'
import { tabTitle, tabKey, isPdfFile } from '../../../learn/tabs'
import { setFocus, focusTabsInGroup, findSideTargetTab } from '../../../learn/groups'
import { resolveDisplayedConversation, setNoteFormat, updateFileNode } from '../../../learn/v4/view'
import { getNode, getNodeOfKind, getNodesByKind, getParent } from '../../../learn/v4/selectors'
import { patchNodeDataInStore } from '../../../learn/v4/storeOps'
import type { NoteFormat } from '../../../learn/noteFormat'
import { wsRelOfTab } from '../../../learn/workspace'
import { userAbsPath } from '../../../lib/storage'
import { getOutlineSlot } from '../../../lib/outline'
import { isWeb } from '../../../lib/native'
import { openExternalLink } from '../../../lib/externalLink'
import { CHIP_MIME, parseChipJson } from '../../../lib/chipSyntax'
import { parseSuperHref, handleSuperLink } from '../../../lib/nodeLink'
import { t } from '../../../i18n'
import TabBar from '../TabBar'
import WebTabLayer, { type WebTab } from '../web/WebTabLayer'
import VideoTabLayer, { type VideoTab } from '../../video/VideoTabLayer'
import FindBar from '../FindBar'
import SuperDocView from '../SuperDocView'
import DraftDoc from '../DraftDoc'
import ExamCopyView from '../ExamCopyView'
import OutlineGuideView from '../OutlineGuideView'
import DocFloat from '../DocFloat'
import { computeRelations } from '../docRelations/computeRelations'
import PluginDoc from '../../plugins/PluginDoc'
import SponsorsDoc from '../../sponsor/SponsorsDoc'
import VimCheatSheetView from '../vim/VimCheatSheetView'
import { SettingsPage } from '../../settings/SettingsPage'
import { PromptFileView } from '../agent-team/PromptFileView'
import UserTabPane from '../../user/UserTabPane'
import TerminalTabPane from '../../terminal/TerminalTabPane'
import UsagePanel from '../../settings/UsagePanel'
import ClassroomView from '../classroom/ClassroomView'
import AgentTeamPage from '../agent-team/AgentTeamPage'
import { SchedulePage } from '../../schedule/SchedulePage'
import MindPanel from '../../agent/MindPanel'
import { EmptyDoc } from './chrome'
import { DocPane } from './DocPane'
import { OutlinePane } from './OutlinePane'
import { FileTabLayer } from './FileTabLayer'
import { EditorTabLayer } from './EditorTabLayer'
import { SideSplitLayout } from './SideSplitLayout'
import { FixSideWebNotice } from './FixSideWebNotice'
import { paneInfo, examCopyOf, conceptKeysOf } from './panes'
import { createVideoTabBridge } from './videoTabBridge'
import { returnToAgentPage } from './agentSlotTabs'
import { memoryDocKey } from '../../../lib/memoryMode'
import { ZONE_BOX } from './drag'

import type { GroupBodyCtx } from './GroupBodyCtx'

/**
/**
 * 一格正文的完整渲染：页签栏（含收起补间）、页签类型分派、常驻正文/大纲/视频/网页层、
 * 查找条、悬浮组、纯净阅读按钮与拖页签落点高亮。
 *
 * 从 LearnWorkspace.renderGroup 原样搬入：格内派生在这里现算，宿主能力全部走 ctx。
 */
export function renderGroupBody(ctx: GroupBodyCtx) {
  const {
    groupId,
    store,
    docs,
    getLatest,
    set,
    onToast,
    openTab,
    users,
    activeUserId,
    onSelectUser,
    onCreateUser,
    onUpdateUser,
    onDeleteUser,
    onSignOut,
    tabOwners,
    shownTabIds,
    residentPanes,
    activeGoalId,
    activeTab,
    docView,
    docSource,
    docPending,
    unsavedIds,
    tabTrails,
    webMeta,
    patchWebMeta,
    outlineFocus,
    handleOutlineFocusHandled,
    pure,
    pureMoving: _pureMoving,
    toggleZen,
    findMode,
    findTick,
    setFindMode,
    docSaving,
    docSaveError,
    localSaved,
    localTicks,
    editDocSource,
    stageLocalDraft,
    stageNewFileDraft,
    saveDocNow,
    closeTab,
    setTabView,
    rememberScroll,
    docScale,
    editorScale,
    activateTab,
    reorderTabList,
    toggleTabPin,
    onTabDragMove,
    onTabDrop,
    tabDrag,
    tabDocPayload,
    openChipInGroup,
    openNewFileInPlace,
    pickLocalInPlace,
    openWebInPlace,
    openNewGoalInPlace,
    openWebTab,
    openBlankTab,
    commitWebUrl,
    pendingJumpsRef,
    isTabFavorite,
    toggleTabFavorite,
    isUrlFavorite,
    toggleUrlFavorite,
    favoriteTitleOf,
    openFavorite,
    blankRecents,
    openRecent,
    scheduleActions,
    scheduleRinging,
    memoryCreate,
    memoryUpdate,
    memoryDelete,
    memoryClearWork,
    requestGenerateDoc,
    getNoteActions,
    agent,
    agentSlotDeps,
    updateStructure,
    explorerDocs,
    explorerExams,
    canvasChannel,
    runSuperMethod,
    docBox,
    groupHosts,
    stripHosts,
    examTabTitle,
  } = ctx
  const g = paneInfo(store, docs, groupId, examTabTitle)
  const dg = g
  const gTab = g.tab
  /** 这一格显示的页签 id；回调里用（TS 的收窄穿不进闭包，见下面几处 onChange） */
  const gTabId = gTab?.id ?? ''
  /** 网页页签携带的 URL：闭包里用（TS 的收窄穿不进闭包） */
  const gWebUrl = gTab?.ref.kind === 'web' ? gTab.ref.url : ''
  /**
   * 这一格要不要画左侧悬浮工具条（DocFloat，渲染处在下方，用的是同一个条件）。
   * 同一个条件还决定**正文盒要不要给它让出一条左列**（见正文盒的 pl-[50px]）：
   * 工具条 absolute 锚在格容器上，对调分栏后无论哪一栏排在最左都得从它后面起排——
   * 旧做法让位长在编辑栏 gutter 上，对调后按钮叠在预览正文上、编辑栏前还剩一条
   * 无主的空列（2026-11-14 修复）。
   */
  const hasDocFloat = !!(
    gTab &&
    // 媒体视图（图片 / 音频）上工具条本来就一颗按钮都没有（空壳），不画也不让位
    dg.view !== 'media' &&
    gTab.ref.kind !== 'web' &&
    gTab.ref.kind !== 'settings' &&
    gTab.ref.kind !== 'usage' &&
    gTab.ref.kind !== 'schedule' &&
    gTab.ref.kind !== 'guide' &&
    gTab.ref.kind !== 'mind' &&
    gTab.ref.kind !== 'agentSettings' &&
    gTab.ref.kind !== 'outline' &&
    // 新建文件页不画（用户报的：那一条会压住页头右侧的「保存…」按钮）
    gTab.ref.kind !== 'draft' &&
    // 视频学习页（实验）不画：大纲/视图切换对播放器没有意义（用户定的）
    gTab.ref.kind !== 'video' &&
    // 互动课堂不画：沉浸式独立画布与舞台页面，自成体系不画文档侧栏
    gTab.ref.kind !== 'classroom' &&
    gTab.ref.kind !== 'agentTeam' &&
    // 插件文档页不画：它是参考手册，不是可编辑节点文档
    gTab.ref.kind !== 'pluginDoc' &&
    // 赞助者名单页不画：它是致谢名册
    gTab.ref.kind !== 'sponsors' &&
    // 用户中心页不画：它是个人与账户配置页
    gTab.ref.kind !== 'user' &&
    // 终端控制台页不画：全屏沉浸式终端界面
    gTab.ref.kind !== 'terminal' &&
    // Vim 学习页不画：它是学习与参考手册
    gTab.ref.kind !== 'vim' &&
    // PDF 浏览页不画：严格只读（纯净阅读仍可用 F11）
    !(gTab.ref.kind === 'local' && isPdfFile(gTab.ref.path)) &&
    !(gTab.ref.kind === 'ws' && isPdfFile(gTab.ref.seg))
  )
  const isFocused = groupId === docs.focus
  const gExam = examCopyOf(store, gTab)
  const panes = residentPanes.filter((p) => p.group === groupId)
  /**
   * 这一格**看得见**的页签：公共 + 当前目标，且本目标的排在前面（见 groups/goals）。
   *
   * 页签实体仍全部住在 groups 里（切目标不关页签，切回来原样还在），
   * 这里只是决定「这一格现在把哪几张画在栏上」——所以它同时是页签栏的顺序来源。
   */
  const gVisibleTabs = focusTabsInGroup(
    (g.group?.tabs ?? []).filter((t) => shownTabIds.has(t.id)),
    tabOwners,
    activeGoalId,
  )
  /** Vim :side 页签内传送目标（若当前页签未启用或目标已关闭则为 null） */
  const gSideTarget = findSideTargetTab(docs, gTab)
  /** 固定外侧栏的目标页签：它由外侧栏唯一挂载，主画布不再挂第二枚 guest */
  const fixSideTargetId = store.fixSide?.targetTabId
  const fixSideOwnsTab = Boolean(gTab && fixSideTargetId && gTab.id === fixSideTargetId)
  /**
   * 这一格挂着的网页页签：WebTabLayer 常驻层只挂一份，切页签只藏不卸（见下）。
   * side / fixside 的目标页签由各自的外侧栏唯一挂载，主画布不再挂第二枚 guest。
   */
  const gWebTabs = gVisibleTabs
    .filter((x): x is WebTab => x.ref.kind === 'web')
    .filter((x) => x.id !== gSideTarget?.id && x.id !== fixSideTargetId)
  /** 这一格挂着的视频页签（含创建态）：VideoTabLayer 常驻，切页签只藏不卸（用户定的 keepalive） */
  const gVideoTabs = (g.group?.tabs ?? []).filter((x): x is VideoTab => x.ref.kind === 'video')
  /** 视频页签的五个写库回调（按格现造：onCreate 要关掉本格的草稿页签），见 workspace/videoTabBridge */
  const videoBridge = createVideoTabBridge({ getLatest, set, openTab, activeGoalId, onToast, closeTab, groupId })
  /** 这一格挂着的大纲页签：keepalive 常驻，切页签只藏不卸，切回时保留导图相机视角与选中状态 */
  const gOutlineTabs = (g.group?.tabs ?? []).filter(
    (x): x is LearnTab & { ref: { kind: 'outline'; nodeId: string; goalId?: string } } => x.ref.kind === 'outline',
  )
  /** 这一格挂着的文件页签（本地文件与工作区文件）：keepalive 常驻，切页签只藏不卸，保持编辑器状态与光标 */
  /** 这一格挂着的终端页签：每个终端独立成为一枚顶层页签，keepalive 常驻保活 */
  const gTerminalTabs = (g.group?.tabs ?? []).filter((t) => t.ref.kind === 'terminal')
  /** 这一格挂着的智能体团队页签（按当前目标过滤后 keepalive 常驻保活，切走只藏不卸） */
  const gAgentTeamTabs = gVisibleTabs.filter((t) => t.ref.kind === 'agentTeam')
  const gFileTabs = (g.group?.tabs ?? []).filter((x) => x.ref.kind === 'local' || x.ref.kind === 'ws')
  /** 这一格挂着的教学文档 / 笔记 / 超级文档页签：编辑态常驻层（EditorTabLayer）照此挂起 */
  const gEditorTabs = (g.group?.tabs ?? []).filter(
    (x) => x.ref.kind === 'teach' || x.ref.kind === 'note' || x.ref.kind === 'super',
  )
  /** 当前格处于**编辑态**的那枚页签（view 是 source 才有）；阅读态走 DocPane 的 paneActive */
  const gSourceTabId = gTab && dg.view === 'source' ? gTab.id : null
  /**
   * 当前页签的分栏预览状态键（与 LiveSplitPreview 的 storageKey 同一份口径）：
   * DocFloat 的分栏按钮与教学文档的「进编辑自动展开」都点名广播，只作用于眼前这一份。
   */
  const gPreviewKey = (() => {
    if (!gTab) return ''
    if (gTab.ref.kind === 'super') return 'super:' + gTabId
    if (gTab.ref.kind === 'local') return 'local:' + gTab.ref.path
    if (gTab.ref.kind === 'ws') {
      const rel = wsRelOfTab(store, gTab.ref)
      return rel ? 'local:' + userAbsPath(rel) : ''
    }
    return 'note:' + gTabId
  })()
  const gNodeId = dg.node?.id ?? (gTab?.ref && 'nodeId' in gTab.ref ? (gTab.ref as { nodeId: string }).nodeId : undefined)
  const relations = gNodeId ? computeRelations(store, gNodeId, gTab?.ref) : undefined

  /** 这一格的正文层：切页签的过场、查找条与数据属性都挂在它身上 */
  const boxProps = {
    'data-doc-area': groupId,
    // 焦点格的额外标记：ui.scroll / ui.dom / 导出抓图都只认它（见 lib/docDom）
    'data-doc-area-focus': isFocused ? '' : undefined,
  }
  return (
    <div
      key={groupId}
      ref={(el) => {
        if (el) groupHosts.current.set(groupId, el)
        else groupHosts.current.delete(groupId)
      }}
      /*
       * 指针落在哪一格，焦点就挪到哪一格：ui.dom、Ctrl+S、导出、下一页签都跟着焦点走。
       * 挂在**捕获之外的这一层**（冒泡到这里时正文自己那套处理已经跑完），只改状态、不拦事件。
       */
      onPointerDown={() => {
        const s = getLatest()
        if (s.docArea.focus !== groupId) set({ ...s, docArea: setFocus(s.docArea, groupId) })
      }}
      /*
       * 整格铺 bg-paper：文档、设置、用量、守卫报告……各类页签的正文底色共用这同一层。
       * 有的页签内容自己不带背景（用量页、空格子），不铺的话它们会露出更底层的深色，
       * 切页签时整个文档区一明一暗地跳。
       */
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-paper"
    >
      {/*
        页签栏：纯净阅读时整条收起。

        手法是「格子高度闭合 + 整条向上滑出去」两件事同时做：
        - 高度交给 grid-template-rows 的 1fr → 0fr 补间（Chrome 107 起可补间），
          这样不必去量页签栏此刻多高——它是随页签内容变的；
        - 内容自己 translateY(-100%) 从顶边滑出去，于是看着是「收上去」而不是「被压扁」。

        裁溢出（用的是 overflow-clip，理由见下）**只在收起与补间期间**加：平时必须放开，
        页签顶上那颗棱形（见 TabBar 的 measureMark）是探出栏外的，裁了就没了。
        棱形在补间里确实会被裁掉——它本来就在最上沿，是第一个滑出去的，看不见也不突兀。
      */}
      {/*
        页签栏：纯净阅读（全屏）模式下保留页签栏和页面正文，两侧栏与顶栏收起让位。
        列轨必须锁成 minmax(0,1fr)，避免页签撑出列宽。
      */}
      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)] grid-rows-[1fr]">
        <div className="min-h-0">
          <div>
            <TabBar
              tabs={gVisibleTabs}
              paneTotal={g.group?.tabs.length}
              activeId={g.group?.active ?? null}
              titleOf={(ref) =>
                tabTitle(ref, (id) => getNode(store, id)?.title, examTabTitle, (vid) => getNode(store, vid)?.title ?? store.videos?.find((v) => v.id === vid)?.title)
              }
              trailOf={(ref) => tabTrails[tabKey(ref)] ?? ''}
              onActivate={activateTab}
              onClose={(id, mode, opts) => closeTab(groupId, id, mode, opts)}
              onReorder={(ids) => reorderTabList(groupId, ids)}
              unsaved={unsavedIds}
              onDragMove={onTabDragMove}
              onStripHost={(el) => {
                if (el) stripHosts.current.set(groupId, el)
                else stripHosts.current.delete(groupId)
              }}
              // 上层只认坐标（它知道别的格在哪），TabBar 交出落点那一刻的指针位置
              onDrop={(tabId, _ids, x, y, commit) => onTabDrop(tabId, x, y, commit)}
              // 页签拖进对话输入框时交给它的那份信息（路径信息在这里算，TabBar 不认得 store）
              docPayloadOf={tabDocPayload}
              // web 页签的活标题/站点图标（加载完才有，见 WebTabMeta）
              webMetaOf={(tab) => (tab.ref.kind === 'web' ? webMeta[tab.id] : undefined)}
              // 右键菜单的收藏/取消收藏（见 learn/favorites）
              favoriteOf={isTabFavorite}
              onToggleFavorite={toggleTabFavorite}
              onTogglePin={(tab) => toggleTabPin(groupId, tab)}
              // 资源管理器/外部拖进来的引用落在这一格的页签栏上：还原成页签开在这一格里
              onDropChip={openChipInGroup(groupId)}
              focused={isFocused}
              // 栏上空白处的右键菜单要开新网页页签（见 TabBar 的 BarMenu）；WebUI 模式下不提供
              onOpenWebTab={isWeb() ? undefined : () => openWebTab('')}
              // 「新页签」就长在最后一枚页签后面（原先在顶栏，见 TabBar 的 onNewTab）
              onNewTab={() => openBlankTab()}
              store={store}
              // 纯净阅读开关固定在页签栏右端：跟这一格文档区绑定，不再挂左侧工具条
              rightActions={
                <button
                  type="button"
                  title={pure ? t('退出纯净阅读（F11 / Esc）') : t('进入纯净阅读：收起两侧栏，只留正文（F11）')}
                  aria-pressed={pure}
                  onClick={toggleZen}
                  className={
                    'flex h-7 w-7 items-center justify-center rounded-none border transition ' +
                    (pure
                      ? 'border-seal/50 bg-seal/15 text-seal'
                      : 'border-transparent text-ink-soft hover:bg-line/50 hover:text-ink')
                  }
                >
                  {pure ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </button>
              }
            />
          </div>
        </div>
      </div>

      {/*
        文档内容 + 左侧工具条 + 右上角悬浮组。悬浮组是绝对定位的，所以这一层必须
        relative，并且它是**唯一**能被悬浮组盖住的地方——它不会跑到页签栏或对话栏上去。
      */}
      <div className="relative flex min-h-0 flex-1 flex-col bg-card">
        <SideSplitLayout
          ctx={ctx}
          sourceTab={gTab}
          targetTab={gSideTarget}
          primary={
            <>
              <div
            ref={isFocused ? docBox : undefined}
            {...boxProps}
            className={
              'flex h-full min-h-0 flex-1 flex-col overflow-hidden' +
              /*
               * 左侧工具条（DocFloat）的让位就挂在这里：正文盒整体从工具条后面起排。
               * 让位是「列」不是某个栏的内边距——分栏对调后最左那栏（编辑或预览）
               * 都在它后面，按钮永远不会叠上正文，也不会剩一条无主的空列
               * （画不画工具条与让不让位共用 hasDocFloat 一个条件，不会分家）。
               */
              (hasDocFloat ? ' pl-[50px]' : '')
            }
            onDragOver={(e) => {
            // 整个正文区都是 chip 的落点：资源管理器 / 收藏里拖来的引用，拖到这里
            // 直接开成本格的页签（不必再瞄准上面那条窄页签栏）。系统文件拖入
            // （dataTransfer.files）走 window 级的监听，这里只认 chip。
            if (!e.dataTransfer.types.includes(CHIP_MIME)) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
          }}
          onDrop={(e) => {
            const raw = e.dataTransfer.getData(CHIP_MIME)
            if (!raw) return
            e.preventDefault()
            const p = parseChipJson(raw)
            if (p) openChipInGroup(groupId)(p)
          }}
        >
          {gTab?.ref.kind === 'web' ? (
            /*
              网页页签：正文不归 React 画（guest 进程自己渲染），由下面挂着的
              WebTabLayer 常驻层显示——这里只让出位置，别画任何东西。
              WebUI 模式下不支持内置浏览器，展示在当前浏览器中打开的引导卡片。
            */
            isWeb() ? (
              <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-card p-6 text-center select-none">
                <Globe size={32} className="text-seal/70" />
                <div className="text-[14px] font-semibold text-ink-strong">{t('WebUI 模式不支持内置浏览器')}</div>
                <p className="max-w-md text-[12px] text-ink-faint">
                  {gWebUrl ? t('该网页可在当前浏览器新标签页中打开访问。') : t('WebUI 模式下请直接在当前浏览器中浏览网页。')}
                </p>
                {gWebUrl && (
                  <button
                    type="button"
                    onClick={() => void openExternalLink(gWebUrl)}
                    className="flex items-center gap-1.5 rounded-lg bg-seal px-3 py-1.5 text-[12px] font-medium text-white transition hover:bg-seal-deep cursor-pointer"
                  >
                    <ExternalLink size={13} />
                    {t('在当前浏览器打开')}
                  </button>
                )}
              </div>
            ) : fixSideOwnsTab ? (
              <FixSideWebNotice
                pure={pure}
                onExitZen={toggleZen}
                onReveal={() => {
                  const latest = getLatest()
                  if (!latest.fixSide) return
                  set({ ...latest, fixSide: { ...latest.fixSide, collapsed: false } })
                }}
              />
            ) : null
          ) : gTab?.ref.kind === 'blank' ? (
            /*
              空白页签（底页）：显示无页签引导卡片（打开本地文件 / 浏览网络 / 新建目标），
              并在当前页签中快速就地打开。
            */
            <EmptyDoc
              onNewFile={() => openNewFileInPlace(groupId, gTab.id)}
              onPickLocal={() => void pickLocalInPlace(groupId, gTab.id)}
              onOpenWeb={isWeb() ? undefined : () => openWebInPlace(groupId, gTab.id)}
              onNewGoal={() => openNewGoalInPlace(groupId, gTab.id)}
              hasGoals={(store.goals ?? []).length > 0}
              // 收藏 / 最近打开两栏（原侧栏的「最近打开」区挪到这里，见 EmptyDoc）
              favorites={store.favorites ?? []}
              favoriteTitleOf={favoriteTitleOf}
              onOpenFavorite={openFavorite}
              recents={blankRecents}
              onOpenRecent={openRecent}
            />

          ) : gTab?.ref.kind === 'schedule' ? (
            /*
              日程安排页：用户级的一张提醒清单（见 learn/schedule）。全局一枚页签，
              入口在顶栏日程 tip 与到点提醒弹层；页面自己只管展示与编辑态，写操作
              全部经 scheduleActions 交回这一层。
            */
            <SchedulePage
              store={store}
              actions={scheduleActions}
              onToast={onToast}
              ringingId={scheduleRinging?.id ?? null}
            />
          ) : gTab?.ref.kind === 'usage' ? (
            /*
              用量统计：独立的一枚页签（入口在顶栏用户菜单）。它读的是「台账」
              （ai/usageLog）而不是配置，所以不挤在设置里；页面自己订阅台账重渲染。
            */
            <UsagePanel />
          ) : gTab?.ref.kind === 'video' ? (
            /*
              视频页签：由下面的 VideoTabLayer 常驻层画（切页签只藏不卸，
              播放与已解析的流都留着）。这里只让出位置，别画任何东西。
            */
            null
          ) : gTab?.ref.kind === 'pluginDoc' ? (
            /*
              插件开发文档（设置 → 插件里的入口打开）：契约说明 + 导出 .md。
              静态内容，没有会话态（见 components/plugins/PluginDoc）。
            */
            <PluginDoc />
          ) : gTab?.ref.kind === 'sponsors' ? (
            /*
              赞助者名单与特别鸣谢页签：docs/sponsors.md Markdown 原文渲染。
              静态内容，提供导出与致谢名册（见 components/sponsor/SponsorsDoc）。
            */
            <SponsorsDoc />
          ) : gTab?.ref.kind === 'vim' ? (
            /*
              Vim 命令大全页签：全量按键与命令速查（高密度表格，见 vim/VimCheatSheetView）。
            */
            <VimCheatSheetView />
          ) : gTab?.ref.kind === 'user' ? (
            /*
              用户中心：多用户切换、创建用户、删除用户、编辑用户画像与退出登录。
            */
            <UserTabPane
              users={users ?? []}
              activeUserId={activeUserId ?? null}
              onSelect={onSelectUser ?? (() => {})}
              onCreate={onCreateUser ?? (() => {})}
              onUpdate={onUpdateUser ?? (() => {})}
              onDelete={onDeleteUser ?? (() => {})}
              onSignOut={onSignOut ?? (() => {})}
              onToast={onToast}
            />
          ) : gTab?.ref.kind === 'terminal' ? (
            /*
              终端控制台：由下方的常驻保活层（keepalive）接管，切页签时仅翻 hidden，
              不销毁组件与后台子进程。这里让出位置。
            */
            null
          ) : gTab?.ref.kind === 'classroom' ? (
            /*
              互动课堂：16:9 画布互动教学课堂（画面 + 动作 + 节拍时间轴）。
            */
            <ClassroomView
              key={gTab.ref.nodeId}
              classroomId={gTab.ref.nodeId}
              store={store}
              onUpdateClassroom={(nextEntity) => {
                const latest = getLatest()
                const classroomId = gTab.ref.kind === 'classroom' ? gTab.ref.nodeId : ''
                if (!classroomId) return
                const r = patchNodeDataInStore(latest, classroomId, 'classroom', {
                  course: nextEntity.course ?? null,
                })
                if (r.ok) set(r.store)
              }}
              onOpenTab={(kind, targetId) => {
                if (kind === 'doc') {
                  openTab({ kind: 'teach', nodeId: targetId })
                } else if (kind === 'exam') {
                  const exam = getNodeOfKind(store, targetId, 'exam')
                  if (exam) {
                    openTab({ kind: 'exam', nodeId: exam.id, ...(exam.data.attempts[0] ? { attemptId: exam.data.attempts[0].id } : {}) })
                  }
                } else if (kind === 'file') {
                  const fn = getNodeOfKind(store, targetId, 'file')
                  if (fn) {
                    if (fn.data.fileKind === 'web') openTab({ kind: 'web', url: fn.data.url, key: 'fn_' + fn.id, fileNodeId: fn.id })
                    else openTab({ kind: 'local', path: fn.data.url, title: fn.title })
                  } else {
                    openTab({ kind: 'local', path: targetId })
                  }
                }
              }}
              onGenerateClassroom={canvasChannel?.onGenerateClassroom}
            />
          ) : gTab?.ref.kind === 'agentTeam' ? (
            /* 智能体团队页面：由下方的常驻保活层（keepalive）接管，切页签只藏不卸，这里让出位置 */
            null
          ) : gTab?.ref.kind === 'settings' || gTab?.ref.kind === 'agentSettings' ? (
            /*
              设置页：常规与全局智能体设置合并成一枚页签（tabKey 恒定）。
              左上角分页切换；旧 agentSettings 页签迁移后也落到同一页的智能体分页。
            */
            <SettingsPage ctx={ctx} initialSection={gTab.ref.kind === 'agentSettings' ? 'agent' : undefined} />
          ) : gTab?.ref.kind === 'prompt' ? (
            /* 内置提示词只读页：内容与设置页清单同源，外置文件走普通本地 md 页签 */
            <PromptFileView
              agentId={gTab.ref.agentId}
              layer={gTab.ref.layer}
              fileId={gTab.ref.fileId}
              onBack={() =>
                returnToAgentPage({
                  groupId,
                  promptTabId: gTab.id,
                  agentTabs: gAgentTeamTabs,
                  activeGoalId,
                  activateTab,
                  openTab,
                  closeTab,
                })
              }
            />
          ) : gTab?.ref.kind === 'mind' ? (
            /*
              记忆管理：导师写下的记忆（learn/memory）的查看与编辑。**一枚目标一枚页签**
              （tabKey = 'm:' + goalId），打开时默认筛到该目标的工作记忆；长期记忆跨目标，
              这一页也看得到。目标删掉时页签一起关（见 deleteGoal）。
              界面与设置页里的「记忆管理」是同一份实现（components/agent/MemoryManager）。
            */
            <MindPanel
              goalId={gTab.ref.goalId}
              goals={store.goals}
              memory={store.memory ?? { public: [], personal: {} }}
              onCreate={memoryCreate}
              onUpdate={memoryUpdate}
              onDelete={memoryDelete}
              onClearWork={memoryClearWork}
              onToast={onToast}
            />
          ) : gTab?.ref.kind === 'draft' ? (
            /*
              新建文件：还没有落点、也没有类型的那一份正文（见 DraftDoc）。
              正文住在暂存区里（基准是空文档），保存那一步才问路径与文件名，
              后缀一确定，这枚页签当场换成指向那个文件的本地文件页签。
              没有 key：它不指向任何外部东西，也就没有「重挂重读」这回事。
            */
            <DraftDoc
              draft={dg.draft}
              tabId={gTabId}
              scale={editorScale}
              onDraft={(text) => stageNewFileDraft(gTabId, text)}
              saving={docSaving}
              saveError={docSaveError}
              onSave={() => void saveDocNow()}
            />
          ) : gTab?.ref.kind === 'local' || gTab?.ref.kind === 'ws' ? (
            /*
              本地文件与工作区文件：统一由下方的 FileTabLayer（常驻保活层）接管，
              切页签时仅添加 hidden 挂起，不卸载 CodeMirror 实例与 DOM，切回零延迟，完整保活。
              这里让出位置给常驻层。
            */
            null
          ) : gTab?.ref.kind === 'exam' ? (
            /*
              试卷副本：只读的一次考试（卷子原件 + 那次作答 + 判分 + 错题讲解）。
              它与其它页签最大的不同：**内容不由节点决定**，而是由 examId + attemptId 决定，
              所以它排在前面的分支里，也不受「此刻在看哪个节点」影响。
            */
            gExam.exam && gExam.attempt ? (
              <ExamCopyView exam={gExam.exam} attempt={gExam.attempt} />
            ) : (
              <div className="flex min-h-0 flex-1 items-center justify-center text-[12.5px] text-ink-faint">
                {t('这份试卷已经被删了，这一次考试的内容也一并没了。')}
              </div>
            )
          ) : gTab?.ref.kind === 'outline' ? (
            /*
              大纲页：思维导图采用 keepalive 常驻（见下方的 gOutlineTabs），
              切去其它页签时仅隐藏保活，切回时零延迟复原相机与状态。这里让出位置。
            */
            null
          ) : gTab?.ref.kind === 'guide' ? (
            /*
              大纲导读页签：一份大纲的「导读」讲解（OutlineDoc/OutlineEntity 的 guide），**只读**。
              内容从大纲数据现派生（页签没有状态）——「生成大纲导读」工作流写完 guide 的那一刻
              这里就是成稿；大纲没了或还没写导读时给一句指路。
            */
            <OutlineGuideView store={store} outlineId={gTab.ref.nodeId} scale={docScale} />
          ) : gTab?.ref.kind === 'super' && dg.node && dg.superDoc ? (
            /*
              超级文档：一份完整的可交互 HTML，阅读态跑在沙箱化的 iframe 里（见 SuperDocView）。
              key 绑「节点 + 名字」：换一份就重挂，脚本从头执行、状态归零。
              编辑态不在这里挂——由下方 EditorTabLayer 常驻层渲染（与阅读层只翻 hidden，
              CodeMirror 不重建）；**阅读态每次进都重挂是它的语义**：脚本从头执行。
            */
            dg.view === 'source' ? null : (
              <SuperDocView
                key={dg.node.id + ':super:' + (getNode(store, gTab.ref.nodeId)?.title ?? '')}
                html={dg.superDoc.html}
                onMethodCall={runSuperMethod}
                // 文档里的 moji:super 链接：BRIDGE 拦截后转回来，走上面注册的同一个处理器
                onSuperLink={(href) => {
                  const target = parseSuperHref(href)
                  if (target) handleSuperLink(target)
                }}
              />
            )
          ) : dg.node && dg.source ? (
            /*
              教学文档与笔记：**阅读与编辑都由常驻层渲染**，这里不再按视图分支挂载——
              阅读态在 DocPane（切页签只藏不卸），编辑态在 EditorTabLayer（切模式、切页签
              同样只藏不卸，光标与撤销栈原样保留）。同一份文档只有一枚页签，两种模式就是
              这两层之间翻 hidden（左侧按钮组切换，见 DocFloat）。
            */
            null
          ) : (
            <EmptyDoc
              onNewFile={() => openNewFileInPlace(groupId, gTabId)}
              onPickLocal={() => void pickLocalInPlace(groupId, gTabId)}
              onOpenWeb={isWeb() ? undefined : () => openWebInPlace(groupId, gTabId)}
              onNewGoal={() => openNewGoalInPlace(groupId, gTabId)}
              hasGoals={(store.goals ?? []).length > 0}
              favorites={store.favorites ?? []}
              favoriteTitleOf={favoriteTitleOf}
              onOpenFavorite={openFavorite}
              recents={blankRecents}
              onOpenRecent={openRecent}
            />
          )}

          {/*
            常驻的正文（见 DocPane）：每一格显示着的那一片显示，其余带着 hidden 留在 DOM 里。
            常驻片按**它所属的那一格**分派（见 residentPanes 的 group）：同一片正文在
            两处渲染会各自建一份 DOM，那就白常驻了。
          */}
          {panes.map(({ tab, node, source }) => {
            const paneActive = tab.id === gTab?.id && dg.view === 'preview'
            const goalConvId = resolveDisplayedConversation(store, node.goalId) ?? null
            const isAgentRunning = !!(goalConvId && agent.runningByConversation[goalConvId])
            return (
              <DocPane
                key={tab.id}
                tabId={tab.id}
                active={paneActive}
                node={node}
                source={source}
                // 待写提示说的是「agent 正在给这个节点写文档」，只有眼前这一片才有意义
                pending={paneActive && docPending}
                agentRunning={isAgentRunning}
                onGenerateDoc={requestGenerateDoc}
                onManualWrite={() => {
                  setTabView(tab.id, 'source')
                  if (!source.content.trim()) {
                    editDocSource(tab.id, `# ${node.title}\n\n`)
                  }
                }}
                knownConceptKeys={conceptKeysOf(store, node)}
                goalKnowledge={store.knowledge?.[node.goalId] ?? []}
                // 大纲句柄槽：每片正文对应自己页签的那一份（见 lib/outline 的 OutlineHandle）
                outlineSlot={getOutlineSlot(tab.id)}
                // 读到哪儿了：记在页签 id 上，重启回来接着读（见 lib/docScroll）
                scrollTop={store.docScroll[tab.id]}
                onScrollTop={(top) => rememberScroll(tab.id, top)}
                note={getNoteActions(tab.id, node, source)}
              />
            )
          })}

          {/*
            大纲页常驻层（keepalive）：只要大纲页签在这一格开着，思维导图就常挂在 DOM 中，
            切去其它页签时仅藏不卸，切回时零延迟复原导图相机与选中状态。
          */}
          {gOutlineTabs.map((tab) => {
            /*
             * 结构页签的 ref 上就带着 goalId：节点被删、或根文档换锚之后，
             * 不能再只靠“node 还在 / 它还是 goal.rootNodeId”认出这一页。
             * 少了这一条，删掉根文档时这里会 `return null`，整块结构页直接消失。
             */
            const goalIdHint = tab.ref.kind === 'outline' || tab.ref.kind === 'guide' ? tab.ref.goalId : undefined
            const goal = store.goals.find(
              (g) => g.id === goalIdHint || g.id === tab.ref.nodeId || g.rootNodeId === tab.ref.nodeId,
            )
            const oNode = tab.ref.kind === 'outline' ? getNode(store, tab.ref.nodeId) : null
            if (!oNode && !goal) return null
            const isActive = gTab?.id === tab.id && gTab?.ref.kind !== 'outline' // 结构页已移除：outline 只留作组锚
            return (
              <OutlinePane
                key={tab.id}
                tabId={tab.id}
                active={isActive}
                store={store}
                node={oNode as unknown as import('../../../learn/types').KnowledgeNode | undefined}
                goalId={goal?.id ?? oNode?.goalId ?? ''}
                onChangeStructure={updateStructure}
                docs={explorerDocs}
                exams={explorerExams}
                channel={canvasChannel}
                onToast={onToast}
                focusTarget={outlineFocus}
                onFocusHandled={handleOutlineFocusHandled}
              />
            )
          })}

          {/*
            本地与工作区文件常驻层（keepalive）：所有已打开的文件页签常驻在 DOM 中，
            当前页签激活显示，非激活页签带着 hidden 保持保活，避免切页签时反复销毁重建 CodeMirror。
          */}
          {gFileTabs.length > 0 && (
            <FileTabLayer
              groupId={groupId}
              tabs={gFileTabs}
              activeTabId={gTab?.id ?? null}
              store={store}
              docScale={docScale}
              editorScale={editorScale}
              docSaving={docSaving}
              docSaveError={docSaveError}
              localSaved={localSaved}
              localTicks={localTicks}
              stageLocalDraft={stageLocalDraft}
              closeTab={closeTab}
              openTab={openTab}
              setTabView={setTabView}
              getOutlineSlot={getOutlineSlot}
              onToast={onToast}
            />
          )}

          {/*
            教学文档 / 笔记 / 超级文档的编辑态常驻层（keepalive）：页签开着就挂在 DOM 里，
            处于编辑态的那一份显示，其余（以及处于阅读态的所有份）带着 hidden 保活——
            切模式、切页签都不重建 CodeMirror。阅读态的常驻在上面 DocPane 那一层。
          */}
          {gEditorTabs.length > 0 && (
            <EditorTabLayer
              groupId={groupId}
              tabs={gEditorTabs}
              activeSourceTabId={gSourceTabId}
              store={store}
              editorScale={editorScale}
              docSaving={docSaving}
              editDocSource={editDocSource}
              closeTab={closeTab}
              openTab={openTab}
              rememberScroll={rememberScroll}
            />
          )}
        </div>

        {/*
          网页层（见 components/learn/web/WebTabLayer）：常挂在格子里、切去文档时
          整层藏起来（guest 进程照跑）。z-10 盖过正文，又在拖放高亮（z-30）之下。
        */}
        {/* 视频页签常驻层（keepalive）：开着就挂着，切走只藏不卸（见 VideoTabLayer） */}
        {gVideoTabs.length > 0 && (
          <VideoTabLayer
            tabs={gVideoTabs}
            activeId={gTab?.ref.kind === 'video' ? gTab.id : null}
            store={store}
            onCommitStore={set}
            videos={store.videos}
            videoNodes={getNodesByKind(store, 'video')}
            {...videoBridge}
          />
        )}

        {/* 终端控制台常驻层（keepalive）：开着就挂在 DOM 中，切走只藏不卸（进程持续流式运行，直到页签或应用关闭） */}
        {gTerminalTabs.map((t) => {
          const isCur = gTab?.id === t.id
          const termRef = t.ref as { kind: 'terminal'; termId?: string; shell?: any; title?: string }
          const termId = termRef.termId || t.id
          return (
            <div
              key={t.id}
              className={`absolute inset-0 z-10 flex flex-col ${isCur ? '' : 'hidden pointer-events-none'}`}
            >
              <TerminalTabPane
                tabId={t.id}
                termId={termId}
                shell={termRef.shell}
                active={isCur}
                onToast={onToast}
              />
            </div>
          )
        })}

        {/* 智能体团队常驻保活层（keepalive）：切页签只藏不卸，状态与长连接全保活 */}
        {gAgentTeamTabs.map((t) => {
          const isCur = gTab?.id === t.id
          return (
            <div key={t.id} className={`absolute inset-0 z-10 flex flex-col ${isCur ? '' : 'hidden pointer-events-none'}`}>
              <AgentTeamPage active={isCur} focused={isCur && isFocused} goalId={t.ref.kind === 'agentTeam' ? t.ref.goalId : undefined} agentSlotDeps={agentSlotDeps} />
            </div>
          )
        })}

        {!isWeb() && gWebTabs.length > 0 && (
          <WebTabLayer
            tabs={gWebTabs}
            activeId={gTab?.ref.kind === 'web' ? gTab.id : null}
            meta={webMeta}
            hidden={gTab?.ref.kind !== 'web'}
            onMeta={patchWebMeta}
            onCommitUrl={commitWebUrl}
            // 地址栏的收藏星标（收藏认网址，见 learn/favorites）
            favoriteOf={isUrlFavorite}
            onToggleFavoriteUrl={toggleUrlFavorite}
            fileNodes={getNodesByKind(store, 'file')}
            onUpdateFileNode={(nodeId, patch) => {
              const r = updateFileNode(getLatest(), nodeId, patch)
              if (!('error' in r)) set(r.store)
            }}
            pendingJumpsRef={pendingJumpsRef}
          />
        )}

        {/*
          查找 / 替换条：浮在正文右上角（见 components/learn/FindBar）。
          它是**全局一个**（Ctrl+F 打开的那一条），所以只画在焦点格上：同时冒出两条，
          用户按 Ctrl+F 时根本不知道往哪一条里打字。
        */}
        {isFocused && findMode && (
          <FindBar
            boxRef={docBox}
            source={docView === 'source'}
            mode={findMode}
            onModeChange={setFindMode}
            focusTick={findTick}
            // 替换只在「源码视图 + 有一份归学习数据管的正文」时可用：
            // 本地文件的正文不归 store 管，预览是只读的
            onReplace={
              docView === 'source' && docSource && activeTab
                ? (text) => editDocSource(activeTab.id, text)
                : undefined
            }
            onClose={() => setFindMode(null)}
          />
        )}

        {/*
          悬浮组（这一格右上角，横向一条，见 components/learn/DocFloat）：左半边是这个
          节点的工具（笔记 / 超级文档 / 学习状态 / 试卷），右半边是这份文档的动作
          （源码 / 预览 / 导出）。一个页签都没有的空格子不画。
          画不画的口径收在 hasDocFloat 一个常量里（正文盒的让位也用它，见上）。
        */}
        {hasDocFloat && (
          <DocFloat
            /*
             * 这条竖条锚定在页签容器上（不属于编辑列）：编辑列与预览列对调时保持原位不动。
             *
             * key 绑「格 + 节点」：换节点时重挂，各块 tip 的展开状态自然回到收起；
             * 拖页签分割之后新格里的悬浮组也是新的一份，不会继承旧格展开着的那块。
             */
            key={groupId + ':' + (dg.node?.id ?? gTab.id)}
            view={dg.view}
            previewable={dg.previewable}
            previewKey={gPreviewKey}
            previewHint={
              dg.emptyNote ? t('这份笔记还是空的：先切到编辑模式写点东西，才有得预览') : undefined
            }
            onSwitchView={(v) => {
              // 同一枚页签就地切模式（阅读 ↔ 编辑）：不再开对偶页签（合并后的单页签，
              // 左侧按钮组切换，见 types/tabs 的 view 注释）
              if (v === 'source' || v === 'preview') {
                setTabView(gTabId, v)
              }
            }}
            // 标题大纲：按当前页签的槽取（渲染组件装进去，见 lib/outline 的 OutlineHandle）
            outlineSlot={getOutlineSlot(gTabId)}
            relations={relations}
            onOpenRelation={(ref, item) => {
              if (item?.kind === 'exam' && item.attemptsCount === 0 && item.examId) {
                explorerExams.onStart(item.nodeId, item.examId)
                return
              }
              openTab(ref)
            }}
            onOpenVimConfig={(p) => openTab({ kind: 'local', path: p, title: '.vimrc' }, 'source')}
            noteFormat={gTab?.ref.kind === 'note' ? (dg.source?.format ?? 'markdown') : undefined}
            onChangeNoteFormat={
              gTab?.ref.kind === 'note'
                ? (fmt: NoteFormat) => {
                    const ref = gTab.ref
                    if (ref.kind !== 'note') return
                    const s = getLatest()
                    const host = getParent(s, ref.nodeId)
                    const title = getNode(s, ref.nodeId)?.title
                    if (!host || !title) return
                    const nextStore = setNoteFormat(s, host.id, title, fmt)
                    set(nextStore)
                  }
                : undefined
            }
            // 记忆模式的文档键（教学文档才有；与 NodeNote 里那一次 memoryDocKey 同一公式）
            memoryKey={
              dg.node && dg.source && dg.source.kind === 'teaching'
                ? memoryDocKey(dg.node.id, dg.source.kind, dg.source.note)
                : undefined
            }
          />
        )}

        {/* 纯净阅读入口统一在页签栏右侧固定区（见上方 TabBar.rightActions），画布页不再单独补位 */}
            </>
          }
        />

        {/*
          拖页签的落点高亮：指针停在某一格的边上时，把那半边画出来——
          松手就长成新的一格。中间那一块是「放进这一格」，画满整格。
        */}
        {tabDrag?.over?.group === groupId && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-30">
            <div
              className={
                'absolute rounded-md border-2 border-seal/60 bg-seal/10 transition-all duration-100 ' +
                ZONE_BOX[tabDrag.over.zone]
              }
            />
          </div>
        )}
      </div>
    </div>
  )
}
