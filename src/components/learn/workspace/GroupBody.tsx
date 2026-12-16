import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { LearnTab } from '../../../learn/types'
import { setFocus, focusTabsInGroup, groupOf, promoteActivityTab } from '../../../learn/groups'
import { resolveDisplayedConversation, setNoteFormat } from '../../../learn/v4/view'
import { getNode, getNodeOfKind, getNodesByKind, getParent } from '../../../learn/v4/selectors'
import { localPathOfFileNode } from '../../../learn/fileNodeCopy'
import { annotationsOfNode } from '../../../learn/knowledgeAnnotations'
import type { NoteFormat } from '../../../learn/noteFormat'
import { previewKeyOfTab } from './previewKeyOfTab'
import { getOutlineSlot } from '../../../lib/outline'
import { isWeb } from '../../../lib/native'
import { CHIP_MIME, parseChipJson } from '../../../lib/chipSyntax'
import { parseSuperHref, handleSuperLink } from '../../../lib/nodeLink'
import { t } from '../../../i18n'
import WebTabLayer, { type WebTab } from '../web/WebTabLayer'
import VideoTabLayer, { type VideoTab } from '../../video/VideoTabLayer'
import FindBar from '../FindBar'
import DraftDoc from '../DraftDoc'
import DocFloat from '../DocFloat'
import { computeRelations } from '../docRelations/computeRelations'
import SponsorsDoc from '../../sponsor/SponsorsDoc'
import VimCheatSheetView from '../vim/VimCheatSheetView'
import { PluginPage } from '../../plugins/PluginPage'
import { SettingsTabLayer } from './SettingsTabLayer'
import { SuperdocTabView, ClassroomTabView } from './MediaFileViews'
import { WebUnsupportedPane } from './WebUnsupportedPane'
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
import { paneInfo, conceptKeysOf, hasDocFloat as hasDocFloatOf, withPaneResident } from './panes'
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
 * Full body for one cell: tab bar (collapse transition), type dispatch, resident body /
 * outline / video / web layers, find bar, floating group, drop-target highlight.
 *
 * Moved verbatim from LearnWorkspace.renderGroup; per-cell derivation here, host via ctx.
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
   * This cell's **globally active** tab (group.active): the top tab bar lights it, the side
   * pane attaches to it.
   *
   * It must be read on its own, not inferred from gTab below — in side-pane shape gTab has
   * already been swapped to the side pane's own tab (see paneInfo's override params). Mixing
   * these two would make the side pane "attach to itself".
   */
  const group = groupOf(docs, groupId)
  const globalActiveTab = group?.tabs.find((t) => t.id === group.active) ?? null
  /** Global activation currently sits on the chat page: this is the structural criterion for "side pane attached to the agent page" */
  const splitChatTab = globalActiveTab?.ref.kind === 'agentTeam' ? globalActiveTab : null
  const isFocused = groupId === docs.focus
  /*
   * Which tab the side pane's right column shows: the **side pane's own activation**
   * (agentPane.tabId), separate from this cell's active tab. It must be computed before reading
   * the body info — the whole body branch chain below (node, view, title, floating group, web /
   * terminal / video resident layers) pivots on gTab; swapping this one moves them all together,
   * no need to change each separately.
   *
   * It must still be in this document-area cell (GroupBodyHost folds the side pane away when the
   * tab closes; this is a double guard), and it must not be the chat page itself — otherwise the
   * right column would redraw the left column's chat.
   */
  const paneTabId =
    agentPane?.open &&
    agentPane.tabId &&
    agentPane.tabId !== splitChatTab?.id &&
    group?.tabs.some((t) => t.id === agentPane.tabId)
      ? agentPane.tabId
      : null
  /**
   * Side-pane shape: pane open, body to show, global activation on chat, focused cell.
   *
   * **Also paneInfo's override switch**: never override outside this shape; body follows
   * global activation, else the tapped-tab frame paints the old body before folding.
   */
  const split = Boolean(paneTabId) && isFocused && splitChatTab !== null
  const g = paneInfo(store, docs, groupId, examTabTitle, split ? paneTabId! : undefined)
  const dg = g
  const gTab = g.tab
  /** Tab id shown in this cell; used in callbacks (TS narrowing does not cross into closures, see the onChange spots below) */
  const gTabId = gTab?.id ?? ''
  /** URL carried by the web tab: used in closures (TS narrowing does not cross into closures) */
  const gWebUrl = gTab?.ref.kind === 'web' ? gTab.ref.url : ''
  /**
   * Left floating toolbar (DocFloat, below). The same condition decides whether the body box
   * leaves a left column (pl-[50px]): after column swap the leftmost column starts behind the
   * toolbar; old gutter-on-editor-column left an orphan empty column (fixed 2026-11-14).
   * Criterion lives in panes' hasDocFloat (single source).
   */
  const hasDocFloat = hasDocFloatOf(dg)
  const panes = residentPanes.filter((p) => p.group === groupId)
  // Side pane's own tab is not in the resident list: add it back, else the strip and toolbar
  // are present but the body is blank (see panes' withPaneResident)
  const panesShown = split ? withPaneResident(groupId, dg, panes) : panes
  /**
   * The tabs **visible** here: public + current goal, goal's first (see groups/goals).
   *
   * Entities live in groups (goal switch keeps tabs); this only picks "which few on the strip
   * now" — it is also the strip's ordering source.
   */
  const gVisibleTabs = focusTabsInGroup(
    (g.group?.tabs ?? []).filter((t) => shownTabIds.has(t.id)),
    tabOwners,
    activeGoalId,
  )
  /** Web tabs held in this cell: the WebTabLayer resident layer mounts once; switching tabs only hides, never unmounts (see below). */
  const gWebTabs = gVisibleTabs.filter((x): x is WebTab => x.ref.kind === 'web')
  /** Video tabs held in this cell (including creating state): VideoTabLayer resident; switching tabs only hides, never unmounts (keepalive per user setting) */
  const gVideoTabs = (g.group?.tabs ?? []).filter((x): x is VideoTab => x.ref.kind === 'video')
  /** The five write-store callbacks for video tabs (built per cell: onCreate closes this cell's draft tab), see workspace/videoTabBridge */
  const videoBridge = createVideoTabBridge({ getLatest, set, openTab, activeGoalId, onToast, closeTab, groupId })
  /** Outline tabs held in this cell: keepalive resident; switching tabs only hides, never unmounts; restoring keeps the map camera and selection */
  const gOutlineTabs = (g.group?.tabs ?? []).filter(
    (x): x is LearnTab & { ref: { kind: 'outline'; nodeId: string; goalId?: string } } => x.ref.kind === 'outline',
  )
  /** File tabs held in this cell (local and workspace files): keepalive resident; switching tabs only hides, never unmounts; keeps editor state and caret */
  /** Terminal tabs held in this cell: each terminal becomes its own top-level tab; keepalive resident */
  const gTerminalTabs = (g.group?.tabs ?? []).filter((t) => t.ref.kind === 'terminal')
  /** Agent-team tabs held in this cell (filtered by current goal, keepalive resident; moving away only hides, never unmounts) */
  const gAgentTeamTabs = gVisibleTabs.filter((t) => t.ref.kind === 'agentTeam')
  const gFileTabs = (g.group?.tabs ?? []).filter((x) => x.ref.kind === 'local' || x.ref.kind === 'ws')
  /** Teach / note / super-doc tabs held in this cell: the editing-state resident layer (EditorTabLayer) mounts these the same way */
  const gEditorTabs = (g.group?.tabs ?? []).filter(
    (x) => x.ref.kind === 'teach' || x.ref.kind === 'note' || x.ref.kind === 'super',
  )
  /** The tab in **editing state** for the current cell (only when view is source); reading state goes through DocPane's paneActive */
  const gSourceTabId = gTab && dg.view === 'source' ? gTab.id : null
  const gPreviewKey = previewKeyOfTab(store, gTab, gTabId)
  const gNodeId = dg.node?.id ?? (gTab?.ref && 'nodeId' in gTab.ref ? (gTab.ref as { nodeId: string }).nodeId : undefined)
  const relations = gNodeId ? computeRelations(store, gNodeId, gTab?.ref) : undefined

  /**
   * Strip batches: **Settings and Agent split out** (two top-bar entries, TopbarPageEntries).
   * Top-bar and side-pane share batch and component (groupTabBar); only landing and lit entry differ.
   */
  const strip = stripAppPages(gVisibleTabs)

  /** This cell's body layer: the tab-switch transition, find bar, and data attributes all hang on it */
  const boxProps = {
    'data-doc-area': groupId,
    // Extra marker for the focused cell: ui.scroll / ui.dom / export screenshot all recognize only it (see lib/docDom)
    'data-doc-area-focus': isFocused ? '' : undefined,
  }
  /*
   * Side-pane shape (see workspace/agentPane):
   *
   * User wording (2026-12-02): the pane is **a column grown out of the agent page**, not a
   * second layout nor another strip shape —
   * - Attaches to the agent page: this cell's active tab is chat; chat takes the left column; once
   *   global activation leaves the agent page, pane and right column close together (GroupBodyHost);
   * - The right column is the pane's own strip (horizontal, pinned right-column top) + that body;
   *   it lights the pane's own activation (agentPane.tabId), separate from global activation;
   * - Settings and Agent are not on this strip (two top-bar entries, stripAppPages).
   *
   * Only layout changes, not DOM: chat keepalive layers (gAgentTeamTabs) and body layers stay under
   * one parent, split to two columns by data-doc-split geometry (styles/workspace.css). Parent
   * swap would remount CodeMirror / web guest / terminal wholesale.
   */
  /** Left column width = 100% - side pane share; the live value is read while dragging (see agentPane's effectiveAgentPanePct) */
  const paneLeftPct = 100 - effectiveAgentPanePct()
  const paneVars = split ? ({ '--moji-pane-left': `${paneLeftPct}%` } as CSSProperties) : undefined
  /*
   * **Only one strip in the app** (2026-12-02): top-bar shape portals it to the top-bar middle;
   * side-pane shape moves the whole strip to the pane top (PaneStrip); never both at once.
   *
   * Lit entry and changed activation differ by shape:
   * - Top-bar: lights global activation; tap = global activation.
   * - Side pane: lights the pane's own activation; tap only swaps the right-column body; global
   *   activation stays on chat.
   *
   * The two head app pages (Settings / Agent) **are not this strip**: they stay resident in the
   * top-bar (appEntriesNode), lit only by global activation — in side pane it is still the agent
   * page, so Agent stays lit; that is "which page I'm on".
   */
  const appActiveKind: AppPageKind | null = appPageKindOfTab(globalActiveTab?.ref)
  const tabBarTarget = isFocused ? topTabsSlot : null
  // The two leading buttons (shape toggle / collapse side pane) and "which one lights up" are computed in one place here, see workspaceTabBar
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
       * Whatever cell the pointer lands on, focus moves there: ui.dom, Ctrl+S, export, and next
       * tab all follow focus. Hangs on **this layer outside capture** (by the time it bubbles
       * here the body's own handling has finished); only changes state, does not intercept the
       * event.
       */
      onPointerDown={() => {
        const s = getLatest()
        if (s.docArea.focus !== groupId) set({ ...s, docArea: setFocus(s.docArea, groupId) })
      }}
      /*
       * Paint bg-paper across the whole cell: document, settings, usage, guard report ... each
       * tab's body background shares this same layer. Some tab content carries no background of
       * its own (usage page, blank cell); without this paint they would expose the darker layer
       * below, and the whole document area would flicker light/dark on tab switch.
       */
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-paper"
    >
      {/*
        Landing spot in the top-bar middle; **the whole app has only this one tab strip** (see
        tabBarNode):
        - Top-bar shape: app entries + tab strip land together in the top-bar middle (entries
          left, strip right);
        - Side-pane shape: the whole strip moves into the side pane top (see PaneStrip below); the
          top-bar middle **keeps only those two app entries** — they do not follow the strip
          (user 2026-12-02);
        - No top-bar slot (non-focused cell / early first frame): painted at the cell's own top,
          entries first, strip after, the same way.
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
        Document content + left toolbar + top-right floating group. The floating group is
        absolute-positioned, so this layer must be relative, and it is the **only** place the
        floating group can cover — it will not reach the tab strip or chat strip.

        In side-pane shape this layer is also the coordinate origin for both columns
        (data-doc-split): children split into left/right columns by the geometry rules in
        styles/workspace.css, DOM structure untouched.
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
             * In side-pane shape the body box lands whole in the right column and clears the top
             * tab strip (see [data-doc-right-flex] in workspace.css): it is a flex child, not an
             * absolute layer, so it is pushed with margin, not left.
             */
            data-doc-right-flex=""
            className={
              'flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden' +
              /*
               * The left toolbar (DocFloat) clearance: the body box starts behind the toolbar. It
               * is a "column", not a column's padding — after a swap the leftmost column still
               * starts behind it; buttons never stack, no orphan column remains (shared hasDocFloat).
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
            // The whole body area is a chip drop target: references dragged from the explorer /
            // favorites open directly as this cell's tab here (no need to aim at the narrow tab
            // strip above). System files dropped in (dataTransfer.files) go through the window-level
            // listener; only chips are recognized here.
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
              Web tab: the body is not React-drawn (the guest process renders it itself); the
              resident WebTabLayer below shows it — here we only leave room, draw nothing.
              WebUI mode has no built-in browser; show the guide card to open in the current browser.
            */
            isWeb() ? <WebUnsupportedPane url={gWebUrl} /> : null
          ) : gTab?.ref.kind === 'blank' ? (
            /*
              Blank tab (base page): shows the no-tab guide card (open local file / browse web /
              new goal), opened quickly in place in the current tab.
            */
            <EmptyDoc
              onNewFile={() => openNewFileInPlace(groupId, gTab.id)}
              onPickLocal={() => void pickLocalInPlace(groupId, gTab.id)}
              onOpenWeb={isWeb() ? undefined : () => openWebInPlace(groupId, gTab.id)}
              onNewGoal={() => openNewGoalInPlace(groupId, gTab.id)}
              hasGoals={(store.goals ?? []).length > 0}
              // Favorites / recents columns (the old sidebar's "recents" area moved here, see EmptyDoc)
              favorites={store.favorites ?? []}
              favoriteTitleOf={favoriteTitleOf}
              onOpenFavorite={openFavorite}
              recents={blankRecents}
              onOpenRecent={openRecent} onRemoveRecent={removeRecent}
            />

          ) : gTab?.ref.kind === 'schedule' ? (
            /*
              Schedule page: a user-level reminder list (see learn/schedule), one global tab;
              entry from the top-bar tip and due reminder popup. The page handles display/editing
              only; all writes go back via scheduleActions.
            */
            <SchedulePage
              store={store}
              actions={scheduleActions}
              onToast={onToast}
              ringingId={scheduleRinging?.id ?? null}
            />
          ) : gTab?.ref.kind === 'usage' ? (
            /*
              Usage stats: a standalone tab (entry in the top-bar user menu). It reads the ledger
              (ai/usageLog), not config, so it is not squeezed into settings; the page subscribes
              to the ledger itself for re-render.
            */
            <UsagePanel />
          ) : gTab?.ref.kind === 'knowledge' ? (
            /* Knowledge base: a two-column reader for the current goal's annotations and marks (entries moved from nodes to the goal knowledge base) */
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
              Video tab: drawn by the resident VideoTabLayer below (tab switch only hides, does
              not unmount; playback and parsed streams stay). Here we only leave room, draw nothing.
            */
            null
          ) : gTab?.ref.kind === 'sponsors' ? (
            /*
              Sponsors list and special thanks tab: renders docs/sponsors.md Markdown source.
              Static content; offers export and the credits roster (see components/sponsor/SponsorsDoc).
            */
            <SponsorsDoc />
          ) : gTab?.ref.kind === 'vim' ? (
            /*
              Vim command cheat-sheet tab: full key bindings and command reference (dense table, vim/VimCheatSheetView).
            */
            <VimCheatSheetView />
          ) : gTab?.ref.kind === 'user' ? (
            /*
              User center: multi-user switch, create user, delete user, edit profile, sign out.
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
              Terminal console: taken over by the resident keepalive layer below; tab switch only
              flips hidden, does not destroy the component or background child processes. Leave room.
            */
            null
          ) : gTab?.ref.kind === 'classroom' ? (
            /*
              Classroom: the courseware body is already the .lesson.xml in files; the viewer parses
              it by file content. Legacy nodes (not yet migrated) fall back to data.course.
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
                  // The exam is just one file node: open its tab (the old exam-copy temporary tab is retired)
                  const fn = getNodeOfKind(store, targetId, 'file')
                  const abs = fn ? localPathOfFileNode(store, fn) : null
                  if (fn && abs) openTab({ kind: 'local', path: abs, title: fn.title, fileNodeId: fn.id, goalId: fn.goalId })
                } else if (kind === 'file') {
                  const fn = getNodeOfKind(store, targetId, 'file')
                  if (fn) {
                    if (fn.data.fileKind === 'web') openTab({ kind: 'web', url: fn.data.url, key: 'fn_' + fn.id, fileNodeId: fn.id })
                    else openTab({ kind: 'local', path: localPathOfFileNode(store, fn) ?? fn.data.url, title: fn.title, fileNodeId: fn.id, goalId: fn.goalId })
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
            /* Agent team / settings page: taken over by the resident keepalive layer below; tab switch only hides, does not unmount. Leave room here. */
            null
          ) : gTab?.ref.kind === 'pluginPage' ? (
            /*
              Plugin config page: rendered entirely by the plugin-registered React component (see
              components/plugins/PluginPage). The host only provides the container and error
              boundary; the tab title comes from the title registered with the plugin.
            */
            <PluginPage pluginId={gTab.ref.pluginId} pageId={gTab.ref.pageId} />
          ) : gTab?.ref.kind === 'agentProfile' ? (
            /* Single-agent settings page (who it is, what it runs on; two separate datasets from the settings page's "global agent" tab) */
            <AgentProfileTab ctx={ctx} agentId={gTab.ref.agentId} />
          ) : gTab?.ref.kind === 'prompt' ? (
            /* Built-in prompt read-only page: content shares a source with the settings list; external files go through the ordinary local md tab */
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
              Memory management: view and edit the tutor's memories (learn/memory). One tab per goal
              (tabKey = 'm:' + goalId); opening defaults to that goal's work memory, long-term
              memory spans goals and shows here too; the tab closes with a deleted goal (deleteGoal).
              Same implementation as the settings memory manager (MemoryManager).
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
              New file: the body with no landing spot and no type yet (see DraftDoc). It lives in
              the draft stage (base empty); on save it asks for path and name, and once the suffix
              is set this tab swaps in place to the local file tab. No key: no external target, so
              no "remount and reread".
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
              Local and workspace files: taken over by the FileTabLayer resident layer below; tab
              switch only adds hidden, CodeMirror and DOM stay mounted, switching back zero-latency.
              Leave room for the resident layer.
            */
            null
          ) : gTab?.ref.kind === 'exam' ? (
            /*
              Legacy "exam copy" tab: this page is retired (attempt records are independent HTML
              file nodes). A residual tab in old data gets a note here; such tabs are not reopened.
            */
            <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-[12.5px] text-ink-faint">
              {t('这次作答已经改成独立的记录文件：到试卷节点下面打开那份作答记录。')}
            </div>
          ) : gTab?.ref.kind === 'outline' ? (
            /*
              Outline page: the mind map is keepalive resident (see gOutlineTabs below); switching
              tabs only hides it, switching back restores camera and state at zero latency. Leave room.
            */
            null
          ) : gTab?.ref.kind === 'super' ? (
            /*
              Super doc: the body is already the .html in files; the viewer reads the file and runs
              a sandbox iframe. Key binds the node id: swapping remounts; legacy nodes fall back to data.html.
            */
            <SuperdocTabView
              key={gTab.ref.nodeId}
              store={store}
              nodeId={gTab.ref.nodeId}
              onPatchFileNode={patchFileNode} onMethodCall={runSuperMethod}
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
              Teaching doc and note: **reading and editing both render in resident layers**, no
              view-branch mounting — reading in DocPane, editing in EditorTabLayer (both hide only,
              caret and undo kept). One document has one tab; modes flip hidden between these layers
              (left button group, see DocFloat).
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
            Resident body panes (see DocPane): the pane each cell is showing renders; the rest
            stay in DOM with hidden. Resident panes are dispatched by **the cell they belong to**
            (see residentPanes' group): rendering the same body pane in two places would build a
            separate DOM each, and the residency would be wasted.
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
                // The pending-write hint means "the agent is writing the doc for this node"; it only makes sense for the current pane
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
                // Outline handle slot: each body pane pairs with its own tab's copy (see OutlineHandle in lib/outline)
                outlineSlot={getOutlineSlot(tab.id)}
                // Reading progress: recorded on the tab id; on restart it resumes where it left off (see lib/docScroll)
                scrollTop={store.docScroll[tab.id]}
                onScrollTop={(top) => rememberScroll(tab.id, top)}
                note={getNoteActions(tab.id, node, source)}
              />
            )
          })}

          {/*
            Outline resident layer (keepalive): as long as the outline tab is open in this cell,
            the topology canvas stays mounted in DOM; switching to other tabs only hides it,
            restoring zero-latency brings back camera and selection.
          */}
          {gOutlineTabs.map((tab) => {
            /*
             * The outline tab's ref already carries goalId: after the node is deleted or the root
             * doc re-anchored, you can no longer recognize this page by "the node still exists /
             * it is still goal.rootNodeId" alone. Without this hint, deleting the root doc would
             * hit `return null` here and the whole outline page would vanish.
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
            Local and workspace file resident layer (keepalive): every opened file tab stays in
            DOM; the active tab shows, inactive tabs stay resident with hidden, so CodeMirror is
            not destroyed and rebuilt on every tab switch.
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
            Editing-state resident layer for teach / note / super docs (keepalive): mounted in DOM
            while the tab is open; the copy in editing state shows, the rest (and all copies in
            reading state) stay resident with hidden — neither mode switch nor tab switch rebuilds
            CodeMirror. Reading-state residency lives in the DocPane layer above.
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
          Web layer (WebTabLayer) stays mounted; switching to docs only hides it; video,
          terminal, and agent team are the same. The resident layer's z-10 sits above the body
          but below the drop highlight (z-30).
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

        {/* Terminal console resident layer (keepalive): mounted in DOM while open; moving away only hides it (the process keeps streaming until the tab or app closes) */}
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

        {/* Agent-team resident layer: switching tabs only hides, never unmounts; in side-pane shape it is the chat column left of the right column (only this cell's one is shown) */}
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

        {/* Settings resident layer (keepalive): switching to docs / chat only hides it; left-column pages, drafts, and scroll position are preserved */}
        <SettingsTabLayer tabs={gVisibleTabs.filter((t) => t.ref.kind === 'settings')} activeId={gTab?.id ?? null} ctx={ctx} />

        {/* Side pane top tab strip + drag-width bar (PaneStrip): it lights the side pane's own
            activation, separate from global activation. The two leading buttons (shape toggle /
            collapse side pane) live inside the strip, see afterLeading above */}
        {split ? <PaneStrip>{tabBarNode}</PaneStrip> : null}

        {/* Entrance sweep line: sweeps once when the side pane first opens, then leaves (pure decoration, no events, no layout) */}
        {split ? <div data-doc-pane-sweep="" aria-hidden="true" /> : null}

        {!isWeb() && gWebTabs.length > 0 && (
          <WebTabLayer
            tabs={gWebTabs}
            activeId={gTab?.ref.kind === 'web' ? gTab.id : null}
            meta={webMeta}
            hidden={gTab?.ref.kind !== 'web'}
            onMeta={patchWebMeta}
            onCommitUrl={commitWebUrl}
            // Favorite star in the address bar (favorites keyed by URL, see learn/favorites)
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
          Find / replace bar: floats over the body's top-right corner (see
          components/learn/FindBar). There is **one globally** (the one opened by Ctrl+F), so it
          only paints on the focused cell: if two appeared at once, the user pressing Ctrl+F
          would not know which one to type into.
        */}
        {isFocused && findMode && (
          <FindBar
            boxRef={docBox}
            source={docView === 'source'}
            mode={findMode}
            onModeChange={setFindMode}
            focusTick={findTick}
            // Replace is only available in "source view + a body owned by learning data":
            // local files' body is not managed by the store, and preview is read-only
            onReplace={
              docView === 'source' && docSource && activeTab
                ? (text) => editDocSource(activeTab.id, text)
                : undefined
            }
            onClose={() => setFindMode(null)}
          />
        )}

        {/*
          Floating group (top-right of this cell, a horizontal strip, see
          components/learn/DocFloat): the left half is this node's tools (note / super doc /
          learning state / exam), the right half is this document's actions (source / preview /
          export). A blank cell with no tab at all is not painted. Whether to paint is collected
          in the single hasDocFloat constant (the body box's clearance uses it too, see above).
        */}
        {hasDocFloat && (
          <DocFloat
            /*
             * This vertical strip anchors to the tab container (not the editor column): it stays
             * put when editor and preview columns swap.
             *
             * key binds "cell + node": remounts on node swap, and each tip's expanded state
             * naturally returns to collapsed; after splitting tabs, the floating group in the new
             * cell is also a fresh copy, not inheriting the old cell's expanded block.
             */
            key={groupId + ':' + (dg.node?.id ?? gTabId)}
            view={dg.view}
            previewable={dg.previewable}
            annotScope={gTabId}
            previewKey={gPreviewKey}
            previewHint={
              dg.emptyNote ? t('这份笔记还是空的：先切到编辑模式写点东西，才有得预览') : undefined
            }
            onSwitchView={(v) => {
              // Switch mode in place on the same tab (reading ↔ editing): no paired tab is
              // opened anymore (merged single tab; the left button group switches, see the view
              // comment in types/tabs)
              if (v === 'source' || v === 'preview') {
                setTabView(gTabId, v)
              }
            }}
            // Title outline: taken from the current tab's slot (the rendering component is mounted in, see OutlineHandle in lib/outline)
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
            // Document key for memory mode (teaching docs only; same formula as the memoryDocKey call in NodeNote)
            memoryKey={
              dg.node && dg.source && dg.source.kind === 'teaching'
                ? memoryDocKey(dg.node.id, dg.source.kind, dg.source.note)
                : undefined
            }
          />
        )}

        {/* Canvas page takes no extra slot: the tab strip is unified in the top-bar middle already */}
      </div>
    </div>
  )
}
