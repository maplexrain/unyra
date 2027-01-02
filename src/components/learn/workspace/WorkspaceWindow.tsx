/**
 * Unified workspace window: resource explorer, topology graph, question bank and definitions
 * live as four tabs behind one top toolbar and one overlay shell. Opened by double Ctrl or any
 * of the goal group-chat toolbar entries; switching tabs happens inside the top toolbar.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Database, FolderTree, Library, Network, X } from 'lucide-react'
import type { LearnStore, TabRef } from '../../../learn/types'
import type { StructureMap } from '../../../learn/structure'
import type { ExamActions, NodeDocActions } from '../explorer/types'
import type { CanvasChannelProps } from '../OutlineView'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { t } from '../../../i18n'
import { questionBankOf } from '../../../learn/questionBank'
import { renameGoalInStore } from '../../../learn/v4/goalOps'
import { useDismissOn } from '../../../lib/useDismiss'
import FloatingResourceExplorer from '../resource-explorer/FloatingResourceExplorer'
import QuestionBankWindow from '../questionBank/QuestionBankWindow'
import StructOverlay from './StructOverlay'
import { GroupKnowledgeTab } from './GroupKnowledgeTab'
import type { WorkspaceWindowView } from './useWorkspaceWindow'

export interface WorkspaceWindowProps {
  goalId: string
  view: WorkspaceWindowView
  open: boolean
  closing: boolean
  onViewChange: (view: WorkspaceWindowView) => void
  onClose: () => void
  store: LearnStore
  getLatest: GroupBodyCtx['getLatest']
  set: (store: LearnStore) => void
  openTab: GroupBodyCtx['openTab']
  onToast: (msg: string) => void
  canvasChannel: CanvasChannelProps
  onNewGoal: () => void
  onDeleteGoal?: (goalId: string) => void
  onChangeStructure: (goalId: string, next: StructureMap) => void
  docs: NodeDocActions
  exams: ExamActions
}

const noop = () => undefined

const TABS: Array<{
  key: WorkspaceWindowView
  label: string
  icon: typeof FolderTree
}> = [
  { key: 'resources', label: 'File explorer', icon: FolderTree },
  { key: 'topology', label: 'Topology graph', icon: Network },
  { key: 'question-bank', label: 'Question bank', icon: Database },
  { key: 'glossary', label: 'Explanation', icon: Library },
]

export default function WorkspaceWindow({
  goalId,
  view,
  open,
  closing,
  onViewChange,
  onClose,
  store,
  getLatest,
  set,
  openTab,
  onToast,
  canvasChannel,
  onNewGoal,
  onDeleteGoal,
  onChangeStructure,
  docs,
  exams,
}: WorkspaceWindowProps) {
  const questions = useMemo(() => questionBankOf(store, goalId), [store, goalId])
  // Mount each tab on first visit, then keep it mounted (hidden when inactive) so the topology
  // camera / selection and the explorer state survive tab switches and window close.
  const [visited, setVisited] = useState<ReadonlySet<WorkspaceWindowView>>(() => new Set([view]))
  useEffect(() => {
    setVisited((prev) => (prev.has(view) ? prev : new Set(prev).add(view)))
  }, [view])
  const mounted = (key: WorkspaceWindowView) => visited.has(key) || key === view

  const renameGoal = useCallback(
    (id: string, title: string) => {
      const r = renameGoalInStore(store, id, title)
      if (r.ok) set(r.store)
      else onToast(r.error)
    },
    [store, set, onToast],
  )

  useDismissOn({ onClose: open ? onClose : noop, scroll: false, resize: false })

  const panelClass = (key: WorkspaceWindowView) =>
    view === key ? 'h-full min-h-0' : 'hidden'

  return (
    <div
      aria-hidden={!open}
      style={!open && !closing ? { display: 'none' } : undefined}
      className={
        'topo-overlay fixed inset-0 z-[80] flex items-center justify-center ' +
        (closing ? 'moji-fade-out pointer-events-none' : open ? 'moji-fade-in' : '')
      }
      data-workspace-window=""
      data-workspace-window-view={view}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
        className={
          'topo-window relative flex h-[85vh] w-[90vw] flex-col overflow-hidden ' +
          (closing ? 'moji-struct-out' : open ? 'moji-struct-in' : '')
        }
      >
        <header
          role="tablist"
          data-workspace-toolbar
          className="flex h-11 shrink-0 items-center gap-1 border-b border-line/70 bg-card/55 px-2.5"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon
            const selected = view === tab.key
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={selected}
                data-workspace-tab={tab.key}
                data-active={selected ? 'true' : undefined}
                onClick={() => onViewChange(tab.key)}
                className={
                  'flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition ' +
                  (selected
                    ? 'bg-seal/10 text-seal-deep'
                    : 'text-ink-soft hover:bg-line/45 hover:text-ink')
                }
              >
                <Icon size={14} />
                <span>{t(tab.label)}</span>
              </button>
            )
          })}
          <button
            type="button"
            data-workspace-close
            title={t('Close')}
            aria-label={t('Close')}
            onClick={onClose}
            className="ml-auto flex h-7 w-7 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/55 hover:text-ink"
          >
            <X size={15} />
          </button>
        </header>

        <div className="relative min-h-0 flex-1">
          {mounted('resources') && (
            <div data-workspace-panel="resources" className={panelClass('resources')}>
              <FloatingResourceExplorer
                embedded
                store={store}
                open={open || closing}
                closing={false}
                onCollapse={onClose}
                onNewGoal={onNewGoal}
                onRenameGoal={renameGoal}
                onDeleteGoal={onDeleteGoal}
                onOpenGoal={(gid) => openTab({ kind: 'agentTeam', goalId: gid })}
                onOpenTab={openTab}
                onPreviewTab={(ref: TabRef) => openTab(ref, undefined, { activity: true })}
                onToast={onToast}
              />
            </div>
          )}

          {mounted('topology') && (
            <div data-workspace-panel="topology" className={panelClass('topology')}>
              <StructOverlay
                embedded
                active={view === 'topology'}
                goalId={goalId}
                open={open}
                closing={false}
                store={store}
                onChangeStructure={onChangeStructure}
                docs={docs}
                exams={exams}
                channel={canvasChannel}
                onToast={onToast}
                onClose={onClose}
              />
            </div>
          )}

          {mounted('question-bank') && (
            <div data-workspace-panel="question-bank" className={panelClass('question-bank')}>
              <QuestionBankWindow questions={questions} />
            </div>
          )}

          {mounted('glossary') && (
            <div data-workspace-panel="glossary" className={panelClass('glossary')}>
              <GroupKnowledgeTab
                store={store}
                goalId={goalId}
                getLatest={getLatest}
                set={set}
                openTab={openTab}
                onToast={onToast}
                canvasChannel={canvasChannel}
                onAfterOpenSource={onClose}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
