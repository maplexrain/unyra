import { ExternalLink, Globe } from 'lucide-react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { LearnTab } from '../../../learn/types'
import { setFocus, focusTabsInGroup, groupOf, promoteActivityTab } from '../../../learn/groups'
import { resolveDisplayedConversation, setNoteFormat } from '../../../learn/v4/view'
import { getNode, getNodeOfKind, getNodesByKind, getParent } from '../../../learn/v4/selectors'
import { examRecordOf } from '../../../learn/v4/examOps'
import { localPathOfFileNode } from '../../../learn/fileNodeCopy'
import { annotationsOfNode } from '../../../learn/knowledgeAnnotations'
import type { NoteFormat } from '../../../learn/noteFormat'
import { previewKeyOfTab } from './previewKeyOfTab'
import { getOutlineSlot } from '../../../lib/outline'
import { isWeb } from '../../../lib/native'
import { openExternalLink } from '../../../lib/externalLink'
import { CHIP_MIME, parseChipJson } from '../../../lib/chipSyntax'
import { parseSuperHref, handleSuperLink } from '../../../lib/nodeLink'
import { t } from '../../../i18n'
import WebTabLayer, { type WebTab } from '../web/WebTabLayer'
import VideoTabLayer, { type VideoTab } from '../../video/VideoTabLayer'
import FindBar from '../FindBar'
import DraftDoc from '../DraftDoc'
import ExamCopyView from '../ExamCopyView'
import DocFloat from '../DocFloat'
import { computeRelations } from '../docRelations/computeRelations'
import SponsorsDoc from '../../sponsor/SponsorsDoc'
import VimCheatSheetView from '../vim/VimCheatSheetView'
import { PluginPage } from '../../plugins/PluginPage'
import { SettingsTabLayer } from './SettingsTabLayer'
import { SuperdocTabView, ClassroomTabView } from './MediaFileViews'
import { PromptFileView } from '../agent-team/PromptFileView'
import UserTabPane from '../../user/UserTabPane'
import TerminalTabPane from '../../terminal/TerminalTabPane'
import UsagePanel from '../../settings/UsagePanel'
import AgentTeamPage from '../agent-team/AgentTeamPage'
import { SchedulePage } from '../../schedule/SchedulePage'
import MindPanel from '../../agent/MindPanel'
import { EmptyDoc } from './chrome'
import { DocPane } from './DocPane'
import { OutlinePane } from './OutlinePane'
import { FileTabLayer } from './FileTabLayer'
import { EditorTabLayer } from './EditorTabLayer'
import { paneInfo, examCopyOf, conceptKeysOf, hasDocFloat as hasDocFloatOf, withPaneResident } from './panes'
import { createVideoTabBridge } from './videoTabBridge'
import { applyNodeAutoCache } from './nodeAutoCache'
import { returnToAgentPage, openSettingsTab } from './agentSlotTabs'
import { openUnreadEntry, openTeamPage } from './unreadEntryNavigation'
import { memoryDocKey } from '../../../lib/memoryMode'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { stripAppPages } from './groupTabBar'
import { AppPageEntries, appPageKindOfTab, type AppPageKind } from './AppPageEntries'
import { GroupKnowledgeTab } from './GroupKnowledgeTab'
import { effectiveAgentPanePct, setAgentPaneTab } from './agentPane'
import { PaneStrip } from './PaneStrip'
import { renderWorkspaceTabBar } from './workspaceTabBar'
import { AgentProfileTab } from './AgentProfileTab'
/**
 * 一格正文的完整渲染：页签栏（含收起补间）、页签类型分派、常驻正文/大纲/视频/网页层、
 * 查找条、悬浮组与拖页签落点高亮。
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
    webMeta,
    patchWebMeta,
    outlineFocus,
    handleOutlineFocusHandled,
    topTabsSlot,
    agentPane,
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
    syncLocalFile,
    setTabView,
    rememberScroll,
    docScale,
    editorScale,
    activateTab,
    openChipInGroup, makeFileNode, ensureWebNode, patchFileNode,
    openNewFileInPlace,
    pickLocalInPlace,
    openWebInPlace,
    openNewGoalInPlace,
    commitWebUrl,
    pendingJumpsRef,
    isUrlFavorite,
    toggleUrlFavorite,
    favoriteTitleOf,
    openFavorite,
    blankRecents,
    openRecent, removeRecent,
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
    examTabTitle,
  } = ctx
  /*
   * 这一格的**全局激活**页签（group.active）：顶栏那条页签条点亮它、副栏依附它。
   *
   * 它必须单独取，不能用下面的 gTab 反推——副栏形态下 gTab 已经被换成副栏那一枚了
   * （见 paneInfo 的覆盖参数）。把这两件事混在一处，副栏就会自己「依附自己」。
   */
  const group = groupOf(docs, groupId)
  const globalActiveTab = group?.tabs.find((t) => t.id === group.active) ?? null
  /** 全局激活正停在聊天页：这是「副栏依附在智能体页」的结构性判据 */
  const splitChatTab = globalActiveTab?.ref.kind === 'agentTeam' ? globalActiveTab : null
  const isFocused = groupId === docs.focus
  /*
   * 副栏右列看哪一枚：**副栏自己的激活**（agentPane.tabId），与这一格的激活页签分离。
   * 必须在取正文信息之前算出来——下面整条正文分支链（节点、视图、标题、悬浮组、
   * 网页/终端/视频常驻层）都以 gTab 为轴，换掉这一枚它们就一起跟着走，不用各改一遍。
   *
   * 它必须仍在文档区这一格里（页签被关掉时 GroupBodyHost 会收掉副栏，这里是双保险），
   * 且不能是聊天页自己——否则右列会把左列那份聊天再画一遍。
   */
  const paneTabId =
    agentPane?.open &&
    agentPane.tabId &&
    agentPane.tabId !== splitChatTab?.id &&
    group?.tabs.some((t) => t.id === agentPane.tabId)
      ? agentPane.tabId
      : null
  /**
   * 副栏形态成立：副栏开、有正文可看、全局激活停在聊天页、且是焦点格（非焦点格不进两列）。
   *
   * **它同时是 paneInfo 的覆盖开关**：不在副栏形态时绝不覆盖，正文必须跟着全局激活——
   * 否则「点了顶栏某一枚页签」的那一帧会先把旧正文整幅画出来，再被收栏那一帧换掉。
   */
  const split = Boolean(paneTabId) && isFocused && splitChatTab !== null
  const g = paneInfo(store, docs, groupId, examTabTitle, split ? paneTabId! : undefined)
  const dg = g
  const gTab = g.tab
  /** 这一格显示的页签 id；回调里用（TS 的收窄穿不进闭包，见下面几处 onChange） */
  const gTabId = gTab?.id ?? ''
  /** 网页页签携带的 URL：闭包里用（TS 的收窄穿不进闭包） */
  const gWebUrl = gTab?.ref.kind === 'web' ? gTab.ref.url : ''
  /**
   * 这一格要不要画左侧悬浮工具条（DocFloat，渲染处在下方）。
   * 同一个条件还决定**正文盒要不要给它让出一条左列**（见正文盒的 pl-[50px]）：
   * 工具条 absolute 锚在格容器上，对调分栏后无论哪一栏排在最左都得从它后面起排——
   * 旧做法让位长在编辑栏 gutter 上，对调后按钮叠在预览正文上、编辑栏前还剩一条
   * 无主的空列（2026-11-14 修复）。判据本身收在 panes 的 hasDocFloat（单一来源）。
   */
  const hasDocFloat = hasDocFloatOf(dg)
  const gExam = examCopyOf(store, gTab)
  const panes = residentPanes.filter((p) => p.group === groupId)
  // 副栏那一枚不在常驻名单里（不是这一格的激活页签，重启后也没有「最近显示」的登记）：
  // 补进来，否则右列条与工具条都在、正文却是一片空白（见 panes 的 withPaneResident）
  const panesShown = split ? withPaneResident(groupId, dg, panes) : panes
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
  /**
   * 这一格挂着的网页页签：WebTabLayer 常驻层只挂一份，切页签只藏不卸（见下）。
   */
  const gWebTabs = gVisibleTabs.filter((x): x is WebTab => x.ref.kind === 'web')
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
  const gPreviewKey = previewKeyOfTab(store, gTab, gTabId)
  const gNodeId = dg.node?.id ?? (gTab?.ref && 'nodeId' in gTab.ref ? (gTab.ref as { nodeId: string }).nodeId : undefined)
  const relations = gNodeId ? computeRelations(store, gNodeId, gTab?.ref) : undefined

  /**
   * 栏上画哪几批：**设置与智能体被分离出去**（它们走顶栏两颗常驻入口，见 chrome 的
   * TopbarPageEntries）。顶栏形态与副栏形态用的是同一批、同一个组件（见 groupTabBar），
   * 只是落点与「点亮哪一枚」不同。
   */
  const strip = stripAppPages(gVisibleTabs)

  /** 这一格的正文层：切页签的过场、查找条与数据属性都挂在它身上 */
  const boxProps = {
    'data-doc-area': groupId,
    // 焦点格的额外标记：ui.scroll / ui.dom / 导出抓图都只认它（见 lib/docDom）
    'data-doc-area-focus': isFocused ? '' : undefined,
  }
  /*
   * 副栏形态（见 workspace/agentPane）：
   *
   * 用户口径（2026-12-02 更正版）：副栏是**智能体页面里长出来的一栏**，不是文档区的
   * 第二种排布，也不是页签栏的另一种形态——
   *
   * - 它依附在智能体页：这一格的激活页签必须是聊天页，聊天占左列；全局激活一旦离开
   *   智能体页（用户点了顶栏任一页签），副栏连同右列一起消失（收口在 GroupBodyHost）；
   * - 右列是「**副栏自己的页签条**（水平，贴在右列顶部）+ 该页签正文」，这条页签条
   *   点亮的是**副栏自己的激活**（agentPane.tabId），与全局激活分离——全局激活此刻
   *   还停在聊天页；
   * - 设置与智能体这两页不在这条栏里（它们走顶栏两颗入口，见 stripAppPages）。
   *
   * 所以这里只改布局，不搬 DOM：聊天页的保活层（gAgentTeamTabs 那一堆绝对定位层）
   * 与正文相关的每一层仍在同一个父级下，靠 data-doc-split 的几何规则分到两列
   * （见 styles/workspace.css）。换父会让 CodeMirror / 网页 guest / 终端进程全部重挂。
   */
  /** 左列宽 = 100% - 副栏占比；拖动中读实时值（见 agentPane 的 effectiveAgentPanePct） */
  const paneLeftPct = 100 - effectiveAgentPanePct()
  const paneVars = split ? ({ '--moji-pane-left': `${paneLeftPct}%` } as CSSProperties) : undefined
  /*
   * **全应用只有这一条页签栏**（用户 2026-12-02）：顶栏形态把它 portal 到顶栏中段，
   * 副栏形态整条搬进副栏顶部（见下面 PaneStrip），不存在两条同时画着。
   *
   * 点亮哪一枚、点某枚时改哪一份激活，两种形态不同：
   * - 顶栏形态：点亮全局激活；点某枚 = 全局激活。
   * - 副栏形态：点亮副栏自己的激活；点某枚只换右列正文，全局激活仍停在聊天页。
   *
   * 栏首那两颗应用页（设置 / 智能体）**不属于这条栏**：它们常驻顶栏，不随栏搬家
   * （见下面 appEntriesNode）。所以它们的点亮只看全局激活——副栏形态下全局激活
   * 仍是智能体页，智能体那颗照样亮着，这才是「我现在在哪一页」。
   */
  const appActiveKind: AppPageKind | null = appPageKindOfTab(globalActiveTab?.ref)
  const tabBarTarget = isFocused ? topTabsSlot : null
  // 栏首两颗按钮（形态切换 / 收起副栏）与「点亮哪一枚」都在这一处算，见 workspaceTabBar
  const tabBarNode = renderWorkspaceTabBar(ctx, {
    strip,
    paneTabId,
    split,
    isFocused,
    globalActiveId: globalActiveTab?.id ?? null,
    setAgentPaneTab,
    activateTab,
  })
  const appEntriesNode = (
    <AppPageEntries
      active={appActiveKind}
      unread={ctx.agentUnread}
      showUnread={appActiveKind !== 'agentTeam'}
      divider={!split}
      hasGoal={Boolean(activeGoalId)}
      onOpenSettings={() => openSettingsTab(openTab)}
      onOpenAgentTeam={() => openTeamPage({ tabs: group?.tabs, activeGoalId, activateTab, openTab })}
      onOpenKnowledge={() => openTab({ kind: 'knowledge' })}
      onOpenUnread={(entry) =>
        openUnreadEntry(entry, {
          tabs: group?.tabs, activeGoalId, activateTab, openTab,
          selectConversationIn: agentSlotDeps.selectConversationIn,
        })
      }
    />
  )

  return (
    <div
      key={groupId}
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
        顶栏中段的落点，**全应用只有这一条页签栏**（见 tabBarNode）：
        - 顶栏形态：应用入口 + 页签栏一起落进顶栏中段（入口在左、栏在右）；
        - 副栏形态：页签栏整条搬进副栏顶部（见下面 PaneStrip），顶栏中段**只留那两颗
          应用入口**——它们不跟着栏跑（用户 2026-12-02）；
        - 没有顶栏槽（非焦点格 / 早期首帧）：画在格内自己头上，同样是入口在前、栏在后。
      */}
      {tabBarTarget ? (
        split ? (
          createPortal(appEntriesNode, tabBarTarget)
        ) : (
          createPortal(
            <>
              {appEntriesNode}
              {tabBarNode}
            </>,
            tabBarTarget,
          )
        )
      ) : (
        <div className="grid shrink-0 grid-cols-[minmax(0,1fr)] grid-rows-[1fr]">
          <div className="min-h-0">
            <div>{split ? appEntriesNode : <>{appEntriesNode}{tabBarNode}</>}</div>
          </div>
        </div>
      )}

      {/*
        文档内容 + 左侧工具条 + 右上角悬浮组。悬浮组是绝对定位的，所以这一层必须
        relative，并且它是**唯一**能被悬浮组盖住的地方——它不会跑到页签栏或对话栏上去。

        副栏形态下这一层同时是两列的坐标原点（data-doc-split）：子元素按
        styles/workspace.css 里那几条几何规则分到左右两列，DOM 结构一动不动。
      */}
      <div
        data-doc-split={split ? '' : undefined}
        style={paneVars}
        className={'relative flex min-h-0 flex-1 bg-card ' + (split ? 'flex-row' : 'flex-col')}
      >
        <div
            ref={isFocused ? docBox : undefined}
            {...boxProps}
            /*
             * 副栏形态下正文盒整体落进右列、并让开顶部那条页签条（见 workspace.css 的
             * [data-doc-right-flex]）：它是 flex 子项不是绝对定位层，所以用外边距推，
             * 而不是 left。
             */
            data-doc-right-flex=""
            className={
              'flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden' +
              /*
               * 左侧工具条（DocFloat）的让位就挂在这里：正文盒整体从工具条后面起排。
               * 让位是「列」不是某个栏的内边距——分栏对调后最左那栏（编辑或预览）
               * 都在它后面，按钮永远不会叠上正文，也不会剩一条无主的空列
               * （画不画工具条与让不让位共用 hasDocFloat 一个条件，不会分家）。
               */
              (hasDocFloat ? ' pl-[50px]' : '')
            }
            onPointerDownCapture={() => {
              const tab = gTab
              if (!tab?.activity) return
              const latest = getLatest()
              set({ ...latest, docArea: promoteActivityTab(latest.docArea, tab.id) })
            }}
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
              onOpenRecent={openRecent} onRemoveRecent={removeRecent}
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
          ) : gTab?.ref.kind === 'knowledge' ? (
            /* 知识库：当前目标全部注解与标记的左右双栏阅览台（条目已从节点迁到目标知识库） */
            <GroupKnowledgeTab
              store={store}
              goalId={activeGoalId}
              getLatest={getLatest}
              set={set}
              openTab={openTab}
              onToast={onToast}
              canvasChannel={canvasChannel}
            />
          ) : gTab?.ref.kind === 'video' ? (
            /*
              视频页签：由下面的 VideoTabLayer 常驻层画（切页签只藏不卸，
              播放与已解析的流都留着）。这里只让出位置，别画任何东西。
            */
            null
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
              课堂：课件正文已经是 files 里的 .lesson.xml，查看器按文件内容解析；
              旧节点（还没迁移）仍回退到 data.course。
            */
            <ClassroomTabView
              key={gTab.ref.nodeId}
              store={store}
              nodeId={gTab.ref.nodeId}
              onToast={onToast}
              onOpenTab={(kind, targetId) => {
                if (kind === 'doc') {
                  openTab({ kind: 'teach', nodeId: targetId })
                } else if (kind === 'exam') {
                  const exam = examRecordOf(store, targetId)
                  if (exam) {
                    openTab({ kind: 'exam', nodeId: exam.id, ...(exam.data.attempts[0] ? { attemptId: exam.data.attempts[0].id } : {}) })
                  }
                } else if (kind === 'file') {
                  const fn = getNodeOfKind(store, targetId, 'file')
                  if (fn?.data.viewer === 'exam') {
                    openTab({ kind: 'exam', nodeId: fn.id })
                  } else if (fn) {
                    if (fn.data.fileKind === 'web') openTab({ kind: 'web', url: fn.data.url, key: 'fn_' + fn.id, fileNodeId: fn.id })
                    else openTab({ kind: 'local', path: fn.data.url, title: fn.title, fileNodeId: fn.id, goalId: fn.goalId })
                  } else {
                    openTab({ kind: 'local', path: targetId })
                  }
                }
              }}
              onOpenSource={(() => {
                const fn = getNodeOfKind(store, gTab.ref.nodeId, 'file')
                const abs = fn?.data.fileKind === 'local' ? localPathOfFileNode(store, fn) : null
                return abs && fn
                  ? () =>
                      openTab({
                        kind: 'local',
                        path: abs,
                        title: fn.title,
                        fileNodeId: fn.id,
                        goalId: fn.goalId,
                      })
                  : undefined
              })()}
            />
          ) : gTab?.ref.kind === 'agentTeam' || gTab?.ref.kind === 'settings' ? (
            /* 智能体团队 / 设置页：由下方常驻保活层接管，切页签只藏不卸，这里让出位置 */
            null
          ) : gTab?.ref.kind === 'pluginPage' ? (
            /*
              插件配置页：完全由插件注册的 React 组件渲染（见 components/plugins/PluginPage）。
              宿主只给容器与错误边界，页签标题来自插件注册时的 title。
            */
            <PluginPage pluginId={gTab.ref.pluginId} pageId={gTab.ref.pageId} />
          ) : gTab?.ref.kind === 'agentProfile' ? (
            /* 单智能体设置页（它自己是谁、用什么跑；与设置页的「全局智能体」分页两份数据） */
            <AgentProfileTab ctx={ctx} agentId={gTab.ref.agentId} />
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
              memory={store.memory ?? { personal: {} }}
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
              结构页：思维导图采用 keepalive 常驻（见下方的 gOutlineTabs），
              切去其它页签时仅隐藏保活，切回时零延迟复原相机与状态。这里让出位置。
            */
            null
          ) : gTab?.ref.kind === 'super' ? (
            /*
              超级文档：正文已经是 files 里的 .html，查看器读文件后跑沙箱 iframe。
              key 绑节点 id：换一份就重挂，脚本从头执行；旧节点仍回退 data.html。
            */
            <SuperdocTabView
              key={gTab.ref.nodeId}
              store={store}
              nodeId={gTab.ref.nodeId}
              onMethodCall={runSuperMethod}
              onSuperLink={(href) => {
                const target = parseSuperHref(href)
                if (target) handleSuperLink(target)
              }}
              onOpenSource={(() => {
                const fn = getNodeOfKind(store, gTab.ref.nodeId, 'file')
                const abs = fn?.data.fileKind === 'local' ? localPathOfFileNode(store, fn) : null
                return abs && fn
                  ? () =>
                      openTab({
                        kind: 'local',
                        path: abs,
                        title: fn.title,
                        fileNodeId: fn.id,
                        goalId: fn.goalId,
                      })
                  : undefined
              })()}
              onToast={onToast}
            />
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
              onOpenRecent={openRecent} onRemoveRecent={removeRecent}
            />
          )}

          {/*
            常驻的正文（见 DocPane）：每一格显示着的那一片显示，其余带着 hidden 留在 DOM 里。
            常驻片按**它所属的那一格**分派（见 residentPanes 的 group）：同一片正文在
            两处渲染会各自建一份 DOM，那就白常驻了。
          */}
          {panesShown.map(({ tab, node, source }) => {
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
            结构页常驻层（keepalive）：只要结构页签在这一格开着，拓扑画布就常挂在 DOM 中，
            切去其它页签时仅藏不卸，切回时零延迟复原相机与选中状态。
          */}
          {gOutlineTabs.map((tab) => {
            /*
             * 结构页签的 ref 上就带着 goalId：节点被删、或根文档换锚之后，
             * 不能再只靠“node 还在 / 它还是 goal.rootNodeId”认出这一页。
             * 少了这一条，删掉根文档时这里会 `return null`，整块结构页直接消失。
             */
            const goalIdHint = tab.ref.kind === 'outline' ? tab.ref.goalId : undefined
            const goal = store.goals.find(
              (g) => g.id === goalIdHint || g.id === tab.ref.nodeId || g.rootNodeId === tab.ref.nodeId,
            )
            const oNode = tab.ref.kind === 'outline' ? getNode(store, tab.ref.nodeId) : null
            if (!oNode && !goal) return null
            const isActive = gTab?.id === tab.id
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
              activeTabId={
                gTab && (gTab.ref.kind === 'local' || gTab.ref.kind === 'ws') ? gTab.id : null
              }
              store={store}
              docScale={docScale}
              editorScale={editorScale}
              docSaving={docSaving}
              docSaveError={docSaveError}
              localSaved={localSaved}
              localTicks={localTicks}
              stageLocalDraft={stageLocalDraft}
              onSyncFile={syncLocalFile}
              closeTab={closeTab}
              openTab={openTab}
              setTabView={setTabView}
              getOutlineSlot={getOutlineSlot}
              onToast={onToast}
              onPdfCreateNode={makeFileNode}
              onPatchFileNode={patchFileNode}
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
          网页层（WebTabLayer）常挂，切去文档只藏不卸；视频、终端、智能体团队同理。
          常驻层的 z-10 盖过正文、又在拖放高亮（z-30）之下。
        */}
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
              data-doc-right=""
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

        {/* 智能体团队常驻层：切页签只藏不卸；副栏形态下它就是右列左边的聊天列（只让这一格那位显形） */}
        {gAgentTeamTabs.map((t) => {
          const isCur = gTab?.id === t.id
          const isSplitChat = split && t.id === splitChatTab?.id
          const visible = isCur || isSplitChat
          return (
            <div
              key={t.id}
              data-doc-left={isSplitChat ? '' : undefined}
              className={`moji-chat-layer absolute inset-0 z-10 flex flex-col ${visible ? '' : 'hidden pointer-events-none'}`}
            >
              <AgentTeamPage active={visible} focused={visible && isFocused} groupId={groupId} goalId={t.ref.kind === 'agentTeam' ? t.ref.goalId : undefined} agentSlotDeps={agentSlotDeps} />
            </div>
          )
        })}

        {/* 设置常驻层（keepalive）：切去文档 / 聊天只藏不卸，左栏分页、草稿与滚动位置都保留 */}
        <SettingsTabLayer tabs={gVisibleTabs.filter((t) => t.ref.kind === 'settings')} activeId={gTab?.id ?? null} ctx={ctx} />

        {/* 副栏顶部页签条 + 拖宽条（PaneStrip）：点亮的是副栏自己的激活，与全局激活分离。
            两颗栏首按钮（形态切换 / 收起副栏）都在页签栏里面，见上面的 afterLeading */}
        {split ? <PaneStrip>{tabBarNode}</PaneStrip> : null}

        {/* 入场扫描线：副栏刚撑开时扫一次就撤（纯装饰，不接事件、不占布局） */}
        {split ? <div data-doc-pane-sweep="" aria-hidden="true" /> : null}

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
            webNodes={getNodesByKind(store, 'web')}
            annotationsOf={(nodeId) => annotationsOfNode(store, nodeId)}
            onAutoCache={(node, patch) => applyNodeAutoCache({ getLatest, set }, node, patch)}
            pendingJumpsRef={pendingJumpsRef}
            onEnsureNode={ensureWebNode}
            onActivateTab={activateTab}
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
            key={groupId + ':' + (dg.node?.id ?? gTabId)}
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

        {/* 画布页不额外补位：页签栏已经统一在顶栏中段 */}
      </div>
    </div>
  )
}
