/**
 * Vim `:side` 页签内传送对照窗格：
 * 将工作区中另一枚已打开页签实时渲染到当前页面旁（读/写直接指向原数据源，
 * 被选中的原页签在原位置不受任何影响，仅通过该通道开出一扇实时对照传送窗）。
 */

import { ArrowLeftRight, ExternalLink, Globe, Link2, Video, X } from 'lucide-react'
import type { LearnTab } from '../../../learn/types'
import { tabKey, tabTitle, viewOf } from '../../../learn/tabs'
import { draftOf } from '../../../learn/drafts'
import { wsRelOfTab } from '../../../learn/workspace'
import { userAbsPath } from '../../../lib/storage'
import { getOutlineSlot } from '../../../lib/outline'
import { parseSuperHref, handleSuperLink } from '../../../lib/nodeLink'
import { requestSourceReveal, localRevealKey, nodeRevealKey } from '../../../lib/docReveal'
import { getNode, getNodeOfKind, getParent } from '../../../learn/v4/selectors'
import { patchNodeDataInStore } from '../../../learn/v4/storeOps'
import { isWeb } from '../../../lib/native'
import { t } from '../../../i18n'
import { TabTypeIcon } from '../tabbar/TabIcons'
import LocalDoc from '../LocalDoc'
import SuperDocView from '../SuperDocView'
import DraftDoc from '../DraftDoc'
import ExamCopyView from '../ExamCopyView'
import OutlineGuideView from '../OutlineGuideView'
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
import SourceEditor from '../SourceEditor'
import WebTabLayer, { type WebTab } from '../web/WebTabLayer'
import { conceptKeysOf, emptyNote, examCopyOf, paneOf } from './panes'
import { SRC_SCROLL_SUFFIX } from './constants'
import type { GroupBodyCtx } from './GroupBodyCtx'

export interface SidePortalPaneProps {
  ctx: GroupBodyCtx
  targetTab: LearnTab
  mode?: 'side' | 'fixside'
  /** side 与 fixside 指向同一网页时，由 fixside 唯一挂载，side 只做占位。 */
  webMountedElsewhere?: boolean
  onClose: () => void
  onSwap: () => void
}

export function SidePortalPane({
  ctx,
  targetTab,
  mode = 'side',
  webMountedElsewhere = false,
  onClose,
  onSwap,
}: SidePortalPaneProps) {
  const scopePrefix = mode === 'fixside' ? 'fixside:' : 'side:'
  const {
    store,
    getLatest,
    set,
    onToast,
    openTab,
    docSaving,
    docSaveError,
    localSaved,
    localTicks,
    editDocSource,
    stageLocalDraft,
    stageNewFileDraft,
    setTabView,
    rememberScroll,
    docScale,
    editorScale,
    activateTab,
    openNewFileInPlace,
    pickLocalInPlace,
    openWebInPlace,
    openNewGoalInPlace,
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
    agentSlotDeps,
    updateStructure,
    explorerDocs,
    explorerExams,
    canvasChannel,
    runSuperMethod,
    examTabTitle,
    users,
    activeUserId,
    onSelectUser,
    onCreateUser,
    onUpdateUser,
    onDeleteUser,
    onSignOut,
    groupId,
    webMeta,
    patchWebMeta,
    commitWebUrl,
    pendingJumpsRef,
    isUrlFavorite,
    toggleUrlFavorite,
  } = ctx

  const title = tabTitle(
    targetTab.ref,
    (id) => getNode(store, id)?.title,
    examTabTitle,
    (vid) => getNode(store, vid)?.title ?? store.videos?.find((v) => v.id === vid)?.title,
  )

  const renderContent = () => {
    const ref = targetTab.ref

    if (ref.kind === 'teach' || ref.kind === 'note') {
      const pane = paneOf(store, targetTab)
      if (!pane) {
        return (
          <div className="flex min-h-0 flex-1 items-center justify-center text-[12.5px] text-ink-faint">
            {t('这份文档已经不在了')}
          </div>
        )
      }
      const isEmpty = emptyNote(store, targetTab)
      const curView = viewOf(targetTab, isEmpty)
      if (curView === 'source') {
        const draft = draftOf(store.drafts, targetTab.id)
        const noteExt =
          pane.source.format === 'typst'
            ? '.typ'
            : pane.source.format === 'html'
              ? '.html'
              : pane.source.format === 'text'
                ? '.txt'
                : '.md'
        const revealKey = nodeRevealKey(pane.node.id, pane.source.kind, pane.source.note)
        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <SourceEditor
              value={pane.source.content ?? ''}
              ext={noteExt}
              state={docSaving ? 'saving' : draft === undefined ? 'saved' : 'dirty'}
              label={ref.kind === 'note' ? (getNode(store, ref.nodeId)?.title ?? '') : pane.node.title}
              historyKey={scopePrefix + targetTab.id}
              scale={editorScale}
              revealKey={revealKey}
              scrollTop={store.docScroll[scopePrefix + targetTab.id + SRC_SCROLL_SUFFIX]}
              onScrollTop={(top) => rememberScroll(scopePrefix + targetTab.id + SRC_SCROLL_SUFFIX, top)}
              onChange={(text) => editDocSource(targetTab.id, text)}
            />
          </div>
        )
      }
      return (
        <DocPane
          tabId={scopePrefix + targetTab.id}
          active
          node={pane.node}
          source={pane.source}
          pending={false}
          agentRunning={false}
          onGenerateDoc={requestGenerateDoc}
          onManualWrite={() => {
            setTabView(targetTab.id, 'source')
            if (!pane.source.content.trim()) {
              editDocSource(targetTab.id, `# ${pane.node.title}\n\n`)
            }
          }}
          knownConceptKeys={conceptKeysOf(store, pane.node)}
          goalKnowledge={store.knowledge?.[pane.node.goalId] ?? []}
          outlineSlot={getOutlineSlot(scopePrefix + targetTab.id)}
          scrollTop={store.docScroll[scopePrefix + targetTab.id]}
          onScrollTop={(top) => rememberScroll(scopePrefix + targetTab.id, top)}
          note={getNoteActions(targetTab.id, pane.node, pane.source)}
        />
      )
    }

    if (ref.kind === 'outline') {
      const goal = store.goals.find((g) => g.id === ref.nodeId || g.rootNodeId === ref.nodeId || g.id === ref.goalId)
      const oNode = getNode(store, ref.nodeId)
      if (!oNode && !goal) {
        return (
          <div className="flex min-h-0 flex-1 items-center justify-center text-[12.5px] text-ink-faint">
            {t('这份大纲已经不在了')}
          </div>
        )
      }
      return (
        <OutlinePane
          tabId={scopePrefix + targetTab.id}
          active
          store={store}
          node={oNode as unknown as import('../../../learn/types').KnowledgeNode | undefined}
          goalId={goal?.id ?? oNode?.goalId ?? ''}
          onChangeStructure={updateStructure}
          docs={explorerDocs}
          exams={explorerExams}
          channel={canvasChannel}
          onToast={onToast}
        />
      )
    }

    if (ref.kind === 'guide') {
      return <OutlineGuideView store={store} outlineId={ref.nodeId} scale={docScale} />
    }

    if (ref.kind === 'super') {
      const superNode = getNodeOfKind(store, ref.nodeId, 'superdoc')
      const host = getParent(store, ref.nodeId)
      const superDoc = superNode ? { html: superNode.data.html, title: superNode.title } : null
      const node = host
      if (!superDoc || !node) {
        return (
          <div className="flex min-h-0 flex-1 items-center justify-center text-[12.5px] text-ink-faint">
            {t('这份超级文档已经不在了')}
          </div>
        )
      }
      const curView = viewOf(targetTab, false)
      if (curView === 'source') {
        const draft = draftOf(store.drafts, targetTab.id)
        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <SourceEditor
              value={draft ?? superDoc.html}
              ext=".html"
              state={docSaving ? 'saving' : draft === undefined ? 'saved' : 'dirty'}
              label={superDoc.title}
              historyKey={'side:' + targetTab.id}
              scale={editorScale}
              onChange={(text) => editDocSource(targetTab.id, text)}
            />
          </div>
        )
      }
      return (
        <SuperDocView
          key={'side:' + ref.nodeId}
          html={superDoc.html}
          onMethodCall={runSuperMethod}
          onSuperLink={(href) => {
            const target = parseSuperHref(href)
            if (target) handleSuperLink(target)
          }}
        />
      )
    }

    if (ref.kind === 'prompt') {
      return (
        <PromptFileView
          agentId={ref.agentId}
          layer={ref.layer}
          fileId={ref.fileId}
          onBack={onClose}
        />
      )
    }

    if (ref.kind === 'local' || ref.kind === 'ws') {
      const absPath =
        ref.kind === 'local'
          ? ref.path
          : (() => {
              const rel = wsRelOfTab(store, ref)
              return rel ? userAbsPath(rel) : null
            })()
      if (!absPath) {
        return (
          <div className="flex min-h-0 flex-1 items-center justify-center text-[12.5px] text-ink-faint">
            {t('这份工作区文件已经不在了（节点或项目被删掉了）')}
          </div>
        )
      }
      return (
        <LocalDoc
          path={absPath}
          view={viewOf(targetTab, false)}
          scale={docScale}
          editorScale={editorScale}
          draft={draftOf(store.drafts, targetTab.id)}
          savedText={localSaved?.path === absPath ? localSaved.text : undefined}
          tick={localTicks[absPath] ?? 0}
          onDraft={(text) => stageLocalDraft(targetTab.id, text)}
          saving={docSaving}
          saveError={docSaveError}
          onMissing={onClose}
          outlineSlot={getOutlineSlot('side:' + targetTab.id)}
          onNeedEdit={() => setTabView(targetTab.id, 'source')}
          onRevealSource={(loc) => {
            requestSourceReveal(localRevealKey(absPath), loc.start, loc.end)
            setTabView(targetTab.id, 'source')
          }}
          onToast={onToast}
        />
      )
    }

    if (ref.kind === 'exam') {
      const gExam = examCopyOf(store, targetTab)
      return gExam.exam && gExam.attempt ? (
        <ExamCopyView exam={gExam.exam} attempt={gExam.attempt} />
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center text-[12.5px] text-ink-faint">
          {t('这份试卷已经被删了，这一次考试的内容也一并没了。')}
        </div>
      )
    }

    if (ref.kind === 'agentTeam') {
      return (
        <AgentTeamPage
          active
          focused={false}
          goalId={ref.goalId}
          persistLayout={false}
          agentSlotDeps={agentSlotDeps}
        />
      )
    }

    if (ref.kind === 'terminal') {
      const termId = ref.termId || targetTab.id
      return <TerminalTabPane tabId={scopePrefix + targetTab.id} termId={termId} shell={ref.shell} active onToast={onToast} />
    }

    if (ref.kind === 'settings' || ref.kind === 'agentSettings') {
      return (
        <SettingsPage
          ctx={ctx}
          initialSection={ref.kind === 'agentSettings' ? 'agent' : undefined}
        />
      )
    }

    if (ref.kind === 'mind') {
      return (
        <MindPanel
          goalId={ref.goalId}
          goals={store.goals}
          memory={store.memory ?? { public: [], personal: {} }}
          onCreate={memoryCreate}
          onUpdate={memoryUpdate}
          onDelete={memoryDelete}
          onClearWork={memoryClearWork}
          onToast={onToast}
        />
      )
    }

    if (ref.kind === 'usage') return <UsagePanel />
    if (ref.kind === 'vim') return <VimCheatSheetView />
    if (ref.kind === 'pluginDoc') return <PluginDoc />
    if (ref.kind === 'sponsors') return <SponsorsDoc />

    if (ref.kind === 'schedule') {
      return (
        <SchedulePage
          store={store}
          actions={scheduleActions}
          onToast={onToast}
          ringingId={scheduleRinging?.id ?? null}
        />
      )
    }

    if (ref.kind === 'user') {
      return (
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
      )
    }

    if (ref.kind === 'classroom') {
      return (
        <ClassroomView
          key={'side:' + ref.nodeId}
          classroomId={ref.nodeId}
          store={store}
          onUpdateClassroom={(nextEntity) => {
            const latest = getLatest()
            const r = patchNodeDataInStore(latest, ref.nodeId, 'classroom', { course: nextEntity.course ?? null })
            if (r.ok) set(r.store)
          }}
          onOpenTab={(kind, targetId) => {
            if (kind === 'doc') openTab({ kind: 'teach', nodeId: targetId })
          }}
          onGenerateClassroom={canvasChannel?.onGenerateClassroom}
        />
      )
    }

    if (ref.kind === 'draft') {
      return (
        <DraftDoc
          draft={draftOf(store.drafts, targetTab.id) ?? ''}
          tabId={targetTab.id}
          scale={editorScale}
          onDraft={(text) => stageNewFileDraft(targetTab.id, text)}
          saving={docSaving}
          saveError={docSaveError}
          onSave={() => {}}
        />
      )
    }

    if (ref.kind === 'web') {
      if (webMountedElsewhere) {
        return (
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-card p-6 text-center select-none">
            <Globe size={30} className="text-seal/70" />
            <div className="text-[13.5px] font-semibold text-ink-strong">{t('此网页在固定外侧栏中')}</div>
            <p className="max-w-sm text-[12px] text-ink-faint">
              {t('同一份页面只挂一枚 webview；这里不再重复挂载，关掉并排对照即可。')}
            </p>
          </div>
        )
      }
      /*
       * side 里的网页 tab 就是原页签的同一枚 webview：用原 tab.id 挂载，
       * 主画布不再为它挂第二枚 guest，滚动、历史、表单都只有一份。
       * side 自己的滚动/历史 key 仍由 scopePrefix 隔离（见上方 historyKey）。
       */
      const sideTab: WebTab = { ...targetTab, ref }
      return (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <WebTabLayer
            tabs={[sideTab]}
            activeId={targetTab.id}
            meta={{ [targetTab.id]: webMeta[targetTab.id] ?? { url: ref.url } }}
            hidden={false}
            onMeta={(_tabId, patch) => patchWebMeta(targetTab.id, patch)}
            onCommitUrl={(_tabId, url) => commitWebUrl(targetTab.id, url)}
            favoriteOf={isUrlFavorite}
            onToggleFavoriteUrl={toggleUrlFavorite}
            pendingJumpsRef={pendingJumpsRef}
          />
        </div>
      )
    }

    if (ref.kind === 'video') {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-card p-6 text-center">
          <Video size={30} className="text-rose-400" />
          <div className="text-[13.5px] font-semibold text-ink-strong">{title}</div>
          <p className="max-w-sm text-[12px] text-ink-faint">
            {t('视频播放器保留在原页签中以免重播中断，点击下方可快速切回原页签')}
          </p>
          <button
            type="button"
            onClick={() => activateTab(targetTab.id)}
            className="flex items-center gap-1.5 rounded-lg border border-line-strong/80 bg-paper px-3 py-1.5 text-[12px] font-medium text-ink-strong transition hover:bg-line/40"
          >
            <Link2 size={13} />
            {t('切到原页签')}
          </button>
        </div>
      )
    }

    return (
      <EmptyDoc
        onNewFile={() => openNewFileInPlace(groupId, targetTab.id)}
        onPickLocal={() => void pickLocalInPlace(groupId, targetTab.id)}
        onOpenWeb={isWeb() ? undefined : () => openWebInPlace(groupId, targetTab.id)}
        onNewGoal={() => openNewGoalInPlace(groupId, targetTab.id)}
        hasGoals={(store.goals ?? []).length > 0}
        favorites={store.favorites ?? []}
        favoriteTitleOf={favoriteTitleOf}
        onOpenFavorite={openFavorite}
        recents={blankRecents}
        onOpenRecent={openRecent}
      />
    )
  }

  // note key on targetTab ensures switching :side target remounts cleanly when target changes
  void tabKey
  return (
    <div
      data-side-portal-id={targetTab.id}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-card"
    >
      <header
        className={
          'flex shrink-0 items-center justify-between gap-2 px-3 select-none ' +
          (mode === 'fixside'
            ? 'h-[34px] pt-1 border-b border-line-strong bg-paper/40'
            : 'h-8 border-b border-line/60 bg-paper/75')
        }
      >
        <div className="flex min-w-0 items-center gap-2">
          <TabTypeIcon tab={targetTab.ref} />
          <span title={title} className="truncate text-[12px] font-medium text-ink-strong">
            {title}
          </span>
          <span className="shrink-0 rounded-md border border-seal/25 bg-seal/10 px-1.5 py-0.5 text-[9.5px] font-medium leading-none text-seal">
            {mode === 'fixside' ? t('固定外侧栏') : t('传送对照')}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onSwap}
            title={t('对调左右位置（也可双击中间分割线）')}
            aria-label={t('对调左右位置')}
            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/50 hover:text-ink"
          >
            <ArrowLeftRight size={12.5} />
          </button>
          <button
            type="button"
            onClick={() => activateTab(targetTab.id)}
            title={t('定位到原页签')}
            aria-label={t('定位到原页签')}
            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/50 hover:text-ink"
          >
            <ExternalLink size={12.5} />
          </button>
          <button
            type="button"
            onClick={onClose}
            title={mode === 'fixside' ? t('关闭固定外侧栏') : t('关闭并排对照')}
            aria-label={mode === 'fixside' ? t('关闭固定外侧栏') : t('关闭并排对照')}
            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-faint transition hover:bg-seal/15 hover:text-seal"
          >
            <X size={13} />
          </button>
        </div>
      </header>

      <div key={targetTab.id} className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {renderContent()}
      </div>
    </div>
  )
}
