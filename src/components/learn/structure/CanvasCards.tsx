/**
 * Card rendering for the structure canvas (shell): lays out each displayCards card — card root
 * (position, state, shadow), header (cards/CardHeader), type-dispatched card body (cards/*Body),
 * ports on both ends (cards/CardPorts), and notes outside the card. Cards outside the viewport
 * render only a lightweight placeholder.
 *
 * Pure presentational component: props item by item + inline callbacks; all state held by the host.
 * Styling (tint / radius / shadow / motion) lives in styles/topology.css; here only class names and
 * data-kind are attached. Geometry (width, height, title row height, goal item row height) is owned
 * by learn/v4/canvasMetrics.ts; this file does not touch it.
 */

import { Fragment, memo, useCallback, useMemo } from 'react'
import type { CSSProperties, Dispatch, SetStateAction } from 'react'
import type { Annotation, FileNodeKind, LearnStore } from '../../../learn/types'
import type { HeightOf } from '../../../learn/structure'
import { cardWidthOf } from '../../../learn/structure'
import type { NodeKind } from '../../../learn/v4/types'
import type { ExamActions, NodeDocActions } from '../explorer/types'
import { t } from '../../../i18n'
import type { ChannelReply, ChannelResult, MenuState } from './canvasTypes'
import type { ProjDirState, ProjRow } from './canvasProjectTrees'
import { requestAnnotationJump } from '../annotationJump'
import { toneOf, toneStyleOf, type CardView } from './structureView'
import { FileCardRow, FilePathBar, VideoCardRow, absoluteLocalPathOf } from './CanvasCardRows'
import { WebCardRow } from './WebCardRow'
import { CardHeader, CardMeta } from './cards/CardHeader'
import { CardPorts } from './cards/CardPorts'
import { NodeFocusButton } from './NodeFocusButton'
import { NodeClaimFlag } from './NodeClaimFlag'
import { DocBody } from './cards/DocBody'
import { ExamBody } from './cards/ExamBody'
import { GroupBody } from './cards/GroupBody'
import { ProjectBody } from './cards/ProjectBody'

/** Stable empty array: when a card has no annotations, do not allocate a new one every render, or CardHeader's memo is wasted. */
const EMPTY_ANNOTATIONS: Annotation[] = []
/**
 * The card root's inline style is cached by 'card object + actual height': during drag only the
 * dragged card swaps its object (the spread ones in displayCards); the other 80+ cards reuse the
 * same style object, so React does not rewrite 80+ host styles on every dragover.
 */
const cardStyleCache = new WeakMap<CardView, { h: number; style: CSSProperties }>()

export interface CanvasCardsProps {
  displayCards: CardView[]
  selectedId: string | null
  /** Crosshair-focused root node; null = no focus, all cards normal. */
  focusRootId: string | null
  onFocusNode: (uuid: string) => void
  multiIds: Set<string> | null
  /** After crosshair focus, the focused root's upstream/downstream closure; null = not focused, all cards normal. */
  focusIds: Set<string> | null
  height: HeightOf
  /** Dragging node position (local only; coordinates written back on release); in group drag, moves carries each card's new position. */
  draft: { id: string; x: number; y: number; moves?: Record<string, { x: number; y: number }> } | null
  /** The card flashed after a jump (cleared after 900ms). */
  flashId: string | null
  /** Highlight cards that **can serve as a drop target** when dragging out from the list / connecting (null = no gesture). */
  candidateIds: Set<string> | null
  /** Dragged node hovering over a summary card: the summary card enlarges slightly as drop feedback. */
  dropTargetGroupId?: string | null
  /** Whether the onboarding tour is open (tour fake data renders full cards). */
  tourOpen: boolean
  viewportBox: { left: number; top: number; right: number; bottom: number } | null
  /** Set of card uuids with upstream edges (documents not connected to the tree get a dimmed hint). */
  upstreamEdgeSet: Set<string>
  /** Cached host document uuid for exam / superdoc (used by the generate button on blank cards). */
  leafOwnerCache: Map<string, string | null>
  store: LearnStore
  goalId: string
  docs: NodeDocActions
  exams: ExamActions
  setMenu: Dispatch<SetStateAction<MenuState | null>>
  setMenuText: Dispatch<SetStateAction<string>>
  /** Remove one reference row from a summary card (the node itself untouched). */
  onRemoveFromGroup?: (groupUuid: string, memberUuid: string) => void
  onReorderGroupMember?: (groupUuid: string, memberUuid: string, toIndex: number) => void
  onGenerateDoc?: (nodeUuid: string, hint?: string) => void
  /** Click on a topology card's concept list: pin this card; same entry as the body learn link. */
  onLearnConcept?: (nodeId: string, term: string, hint?: string, at?: string) => void
  projExpanded: Record<string, Set<string>>
  projTrees: Record<string, Record<string, ProjDirState>>
  projTreeRows: (uuid: string) => ProjRow[]
  toggleProjRoot: (uuid: string) => void
  toggleProjDir: (uuid: string, dirPath: string) => void
  onOpenProjectFile?: (absPath: string) => void
  onUpdateVideoNode?: (nodeUuid: string, patch: { input?: string; title?: string; titleCustomized?: boolean }) => ChannelResult
  /** Pencil button on the title row: generic rename (file / video / web pages lock the custom title). */
  onRenameNode?: (nodeUuid: string, title: string) => ChannelReply
  onGenerateClassroom?: (classroomId: string) => void
  /** File shell's 'content generation': dispatch a message to the group chat; do not assemble content locally. */
  onGenerateFileContent?: (nodeUuid: string) => void
  /** Re-parse the .exam.xml into the node cache before starting an exam. */
  onSyncExamFile?: (nodeUuid: string) => Promise<LearnStore | null>
  /** Open a web node tab: clicking an entry in the annotation stats opens the page first, then locates via annotationJump. */
  onOpenFileNode?: (nodeUuid: string) => void
  onBindFile?: (nodeUuid: string, patch: { fileKind?: FileNodeKind; url?: string; title?: string; titleCustomized?: boolean; pathBound?: boolean; manualPath?: boolean }) => ChannelResult
  /** Unbound web card: write the address from the card's input into the node (locked after one write, see learn/v4/kinds/web). */
  onBindWebUrl?: (nodeUuid: string, raw: string) => ChannelResult
  /** User presses a card: clear this card's new-node mark (auto-selected-on-create does not count). */
  onMarkNodeSeen?: (nodeUuid: string) => void
  onToast?: (msg: string) => void
}

/** The cards in the tour fake data: the onboarding tour digs holes via data-tour-node to find them. */
const TOUR_NODE_ATTR: Record<string, string> = {
  'tour-mock-entry-doc': 'entry-doc',
  'tour-mock-group': 'group',
  'tour-mock-video': 'video',
  'tour-mock-exam': 'exam',
  'tour-mock-note': 'file',
  'tour-mock-superdoc': 'superdoc',
}

export const CanvasCards = memo(function CanvasCards({
  displayCards,
  selectedId,
  focusRootId,
  onFocusNode,
  multiIds,
  focusIds,
  height,
  draft,
  flashId,
  candidateIds,
  dropTargetGroupId,
  tourOpen,
  viewportBox,
  upstreamEdgeSet,
  leafOwnerCache,
  store,
  goalId,
  docs,
  exams,
  setMenu,
  setMenuText,
  onRemoveFromGroup,
  onReorderGroupMember,
  onGenerateDoc,
  onLearnConcept,
  projExpanded,
  projTrees,
  projTreeRows,
  toggleProjRoot,
  toggleProjDir,
  onOpenProjectFile,
  onUpdateVideoNode,
  onRenameNode,
  onGenerateClassroom,
  onGenerateFileContent,
  onSyncExamFile,
  onOpenFileNode,
  onBindFile,
  onBindWebUrl,
  onMarkNodeSeen,
  onToast,
}: CanvasCardsProps) {
  /** Key of an existing concept: same criterion as markLearnLinks in body links, computed by the node title within the goal. */
  const knownConceptKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const node of Object.values(store.nodes)) {
      if (node.goalId === goalId) keys.add(node.title.trim().toLowerCase())
    }
    return keys
  }, [store.nodes, goalId])
  const onOpenTeach = docs.onOpenTeach
  /**
   * Click an annotation on a topology card: queue the request first, then open the matching tab.
   * Opening is async; once the target document / web page mounts, it consumes the request itself:
   * locate scrolls over and flashes; edit opens that annotation's input box directly.
   */
  const openAnnotation = useCallback(
    (card: CardView, annotation: Annotation, action: 'locate' | 'edit'): void => {
      if (card.kind === 'web') {
        requestAnnotationJump(card.uuid, annotation, 'web', action)
        if (onOpenFileNode) onOpenFileNode(card.uuid)
        else onToast?.(t('Cannot open web node'))
        return
      }
      if (card.kind === 'file' && card.file?.fileKind === 'local') {
        requestAnnotationJump(card.uuid, annotation, 'file', action)
        if (onOpenFileNode) onOpenFileNode(card.uuid)
        else onToast?.(t('Could not open file node'))
        return
      }
      requestAnnotationJump(card.uuid, annotation, 'teaching', action)
      onOpenTeach(card.uuid)
    },
    [onOpenTeach, onOpenFileNode, onToast],
  )

  return (
    <>
      {displayCards.map((card) => {
        const selected = selectedId === card.uuid
        const multi = multiIds?.has(card.uuid) ?? false
        const dimmed = focusIds !== null && !focusIds.has(card.uuid)
        const h = height(card)
        const lifted = !!draft && (draft.id === card.uuid || (draft.moves !== undefined && card.uuid in draft.moves))
        /*
         * Tree upstream: every card may have upstream; there is no 'entry root' exemption.
         */
        const hasUpstream = upstreamEdgeSet.has(card.uuid)
        const unassigned = card.kind === 'doc' && !hasUpstream
        const leafOwnerNodeId = leafOwnerCache.get(card.uuid) ?? null
        const claimed = !!card.claim

        const isWebCard =
          card.kind === 'file' &&
          (card.file?.fileKind === 'web' ||
            /^(https?:\/\/|\/\/)/i.test(card.file?.url ?? '') ||
            (card.file?.url ?? '').includes('://'))
        /* Relative-path file: append a line of dynamic absolute path under the card (does not raise the card height, geometry unaffected). */
        const fileAbsPath =
          card.kind === 'file' && !isWebCard && card.file?.url
            ? absoluteLocalPathOf(card.file.url, goalId, card.uuid)
            : null
        // Web nodes are a separate type (see learn/v4/kinds/web): the card body says only 'which page', no url shown.
        const isWebNode = card.kind === 'web'
        /* Paper file nodes match the real suffix in addition to data.viewer: an externally dragged .exam.xml also goes through the paper card. */
        const fileExam =
          card.kind === 'file' &&
          (card.file?.viewer === 'exam' || /\.exam\.xml$/i.test(card.file?.url ?? ''))
        /** Which type the badge and tint follow: a file card bound to a url draws as a web page. */
        const tone: NodeKind = isWebCard ? 'web' : card.kind
        const annotations = card.annotations ?? EMPTY_ANNOTATIONS
        const showAnnotStats = (card.kind === 'doc' || isWebNode || (card.kind === 'file' && card.file?.fileKind === 'local')) && annotations.length > 0

        // Viewport bounding-box clipping: ordinary cards outside the viewport render only a lightweight placeholder container, cutting thousands of complex child DOM nodes.
        const inView =
          !viewportBox ||
          (card.x <= viewportBox.right &&
            card.x + cardWidthOf(card.kind) >= viewportBox.left &&
            card.y <= viewportBox.bottom &&
            card.y + h >= viewportBox.top)
        const mustRender =
          inView ||
          selected ||
          multi ||
          lifted ||
          flashId === card.uuid ||
          (candidateIds?.has(card.uuid) ?? false) ||
          tourOpen
        const tourNode = TOUR_NODE_ATTR[card.uuid]

        return (
          <Fragment key={card.uuid}>
            <div
              data-node-id={card.uuid}
              {...(tourNode ? { 'data-tour-node': tourNode } : {})}
              data-kind={tone}
              onPointerDownCapture={card.isNew ? () => onMarkNodeSeen?.(card.uuid) : undefined}
              className={`topo-card absolute flex flex-col ${toneOf(tone)} ${card.blank ? 'is-blank' : ''} ${
                unassigned ? 'is-unassigned' : ''
              } ${selected ? 'is-selected' : multi ? 'is-multi' : ''} ${
                lifted ? 'is-lifted' : ''
              } ${mustRender ? '' : 'is-ghost'} ${flashId === card.uuid ? 'moji-structure-flash' : ''} ${
                candidateIds?.has(card.uuid) ? 'moji-structure-candidate' : ''
              } ${dimmed ? 'is-dimmed' : ''} ${
                dropTargetGroupId === card.uuid ? 'is-drop-target' : ''
              }`}
              style={(() => {
                const cached = cardStyleCache.get(card)
                if (cached && cached.h === h) return cached.style
                const style: CSSProperties = {
                  ...toneStyleOf(card),
                  left: card.x,
                  top: card.y,
                  width: cardWidthOf(card.kind),
                  minHeight: h,
                  // Hover does not steal the cursor (arrow is fine); only the drag swaps to a grabbing hand — 'draggable' is conveyed by selected state and shadow.
                  cursor: lifted ? 'grabbing' : undefined,
                }
                cardStyleCache.set(card, { h, style })
                return style
              })()}
            >
              {card.claim && mustRender ? (
                <NodeClaimFlag
                  agentId={card.claim.agentId}
                  agentName={card.claim.agentName}
                  avatarId={card.claim.avatarId}
                />
              ) : null}
              {card.isNew && mustRender ? (
                <span
                  className="topo-new-badge"
                  aria-label={t('New node')}
                  title={t('New node: marked as read automatically after it enters view and you close the topology')}
                >
                  NEW
                </span>
              ) : null}
              {mustRender ? (
                <>
                  <NodeFocusButton
                    uuid={card.uuid}
                    active={focusRootId === card.uuid}
                    onFocusNode={onFocusNode}
                  />
                  <CardHeader
                    card={card}
                    tone={tone}
                    isWebNode={isWebNode}
                    annotations={annotations}
                    showAnnotStats={showAnnotStats}
                    onOpenAnnotation={openAnnotation}
                    onRenameNode={onRenameNode}
                    onToast={onToast}
                  />
                  {card.kind !== 'group' && !fileExam && <CardMeta card={card} />}

                  {card.kind === 'group' ? (
                    <GroupBody card={card} onRemoveFromGroup={onRemoveFromGroup} onReorderMember={onReorderGroupMember} />
                  ) : card.kind === 'doc' || card.kind === 'classroom' ? (
                    <DocBody
                      card={card}
                      knownConceptKeys={knownConceptKeys}
                      onLearnConcept={onLearnConcept}
                      onGenerateDoc={claimed ? undefined : onGenerateDoc}
                      onGenerateClassroom={claimed ? undefined : onGenerateClassroom}
                      claimed={claimed}
                    />
                  ) : card.kind === 'exam' || card.kind === 'superdoc' || fileExam ? (
                    <ExamBody
                      card={card}
                      store={store}
                      docs={docs}
                      exams={exams}
                      leafOwnerNodeId={leafOwnerNodeId}
                      onToast={onToast}
                      onGenerateFileContent={claimed ? undefined : onGenerateFileContent}
                      onSyncExamFile={onSyncExamFile}
                    />
                  ) : card.kind === 'video' ? (
                    /*
                      Video card: two-row structure. First row badge + title; second row video unique-id input (URL / BV number).
                      Once confirmed as a video resource, the second row is fixed (read-only; no re-bind edit operations).
                    */
                    <VideoCardRow
                      card={card}
                      store={store}
                      goalId={goalId}
                      onUpdateVideoNode={onUpdateVideoNode}
                    />
                  ) : isWebNode ? (
                    <WebCardRow card={card} onBindUrl={onBindWebUrl} />
                  ) : card.kind === 'file' ? (
                    /*
                      File card: two-row structure. The second row is a responsive input (file / web page auto-detected),
                      with a 'choose local file' button on the inner right (upload to files/ first, dedupe by SHA-256, then reference).
                    */
                    <FileCardRow
                      card={card}
                      store={store}
                      goalId={goalId}
                      onBindFile={onBindFile}
                      onGenerateContent={claimed ? undefined : onGenerateFileContent}
                      onToast={onToast}
                    />
                  ) : card.kind === 'directory' ? (
                    <ProjectBody
                      card={card}
                      projExpanded={projExpanded}
                      projTrees={projTrees}
                      projTreeRows={projTreeRows}
                      toggleProjRoot={toggleProjRoot}
                      toggleProjDir={toggleProjDir}
                      onOpenProjectFile={onOpenProjectFile}
                      setMenu={setMenu}
                      setMenuText={setMenuText}
                    />
                  ) : (
                    <div title={card.subtitle} className="truncate px-3 pb-2 text-[11px] text-ink-soft">
                      {card.subtitle}
                    </div>
                  )}

                  <CardPorts card={card} />
                </>
              ) : (
                <div
                  title={card.title}
                  className="line-clamp-2 flex h-full w-full items-center justify-center px-2 text-center text-[11px] font-medium break-words text-ink-faint/45 select-none"
                >
                  {card.title}
                </div>
              )}
            </div>
            {mustRender && fileAbsPath && (
              <FilePathBar
                path={fileAbsPath}
                dimmed={dimmed}
                onToast={onToast}
                style={{
                  left: card.x,
                  top: card.y + h + 5,
                  width: cardWidthOf(card.kind),
                }}
              />
            )}
            {/*
              Note: a sticky note **pinned outside the card**, following the node.
              Not stuffed inside the card — it would stretch the card and skew the connector anchors and auto-layout;
              once hung outside, it is just a label following the coordinates, unaffected by how the node grows.
            */}
            {card.note && (
              <div
                className={`topo-note absolute ${dimmed ? 'is-dimmed' : ''}`}
                style={{
                  left: card.x,
                  top: card.y + h + (fileAbsPath ? 29 : 6),
                  width: cardWidthOf(card.kind),
                }}
                title={card.note}
              >
                {card.note}
              </div>
            )}
          </Fragment>
        )
      })}
    </>
  )
})
