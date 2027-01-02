import { useCallback, useMemo, useRef } from 'react'
import type { DocView, FileNodeKind, KnowledgeNode, LearnStore, TabRef } from '../../../learn/types'
import { addConversation, markNodeSeenInStore, nodeById, resolveDisplayedConversation, updateWebNode } from '../../../learn/v4/view'
import { normalizeWebInput } from '../../../learn/webUrl'
import { getNodeOfKind, findUpstreamDoc } from '../../../learn/v4/selectors'
import type { NodeKind } from '../../../learn/v4/types'
import type { StructureMap } from '../../../learn/structure'
import { mergeStructure } from '../../../learn/structure'
import { resolveProjectRoot } from '../../../learn/v4/projectView'
import { examAttempted, type Exam } from '../../../learn/exam'
import { examRecordOf, toExam } from '../../../learn/v4/examOps'
import { captureCanvasDelete, type ExplorerUndo } from '../../../learn/undo'
import { ensureFileNodeCopy } from '../../../learn/fileNodeCopy'
import { fileNameFromPath } from '../../../learn/pathAliases'
import { native } from '../../../lib/native'
import type { useAgent } from '../../../learn/useAgent'
import type { useWorkflowStarters } from './useWorkflowStarters'
import type { ExamBridgeApi } from '../../../learn/useExamBridge'
import { t } from '../../../i18n'
import { canvasNodeOps } from './canvasNodeOps'
import { createGoalFile, createGoalTextFile } from '../../../learn/v4/fileOps'
import { EMPTY_DOCX_BASE64 } from '../../../learn/v4/emptyDocx'
import { emptySuperdocHtml } from '../../../learn/superdocFile'
import { emptyLessonXml } from '../../../learn/classroom/xml'
import { createExamFile } from '../../../learn/v4/examFiles'
import type { PalettePreset } from '../structure/canvasTypes'
import {
  fileContentAgentOf,
  fileContentSpecIdOfNode,
  getFileContentSpec,
  isFileContentEmpty,
} from '../../../learn/fileContent/specs'
import { defaultAgentNameOf } from '../../../agent/agentProfile'
import { syncExamFileNode } from '../../../learn/v4/examFileSync'
import { withFileSyncLock } from '../../../learn/v4/fileSyncMutex'
import { rebaseSyncedNode } from '../../../learn/ops/assemble'

type AgentApi = ReturnType<typeof useAgent>
type StartersApi = ReturnType<typeof useWorkflowStarters>

/** Confirmation payload for deleting a node / learning goal (same shape as the host's delete-confirm flow) */
export interface PendingNodeDelete {
  nodeId: string
  title: string
  /** goal = accept only an explicit goal id, whole-goal deletion; node = ordinary document node, never escalated to deleting the goal */
  kind: 'node' | 'goal'
  count: number
}

/** Host capabilities and derived values needed by the unified structure-canvas channel */
export interface CanvasChannelDeps {
  store: LearnStore
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  openTab: (ref: TabRef, preferredView?: DocView) => void
  exam: ExamBridgeApi
  hasKey: boolean
  providerName: string
  onOpenSettings: () => void
  agent: AgentApi
  /** Unified landing for in-body learn links; the topology card concept list goes through this same one */
  openConcept: (parentId: string, term: string, opts?: { hint?: string; at?: string; rewriteLink?: boolean }) => void
  startGenerateClassroom: StartersApi['startGenerateClassroom']
  goalSubtreeSize: (rootOrGoalId: string) => number
  setPendingDelete: (p: PendingNodeDelete | null) => void
  setPendingExamDelete: (e: Exam | null) => void
  setExamDeleteStage: (s: 'warn' | 'final') => void
  /** Undo stack: canvas deletion and the explorer share the same Ctrl+Z */
  pushUndo: (entry: ExplorerUndo) => void
}

/* ---------- Structure canvas channel (create / delete / connect / rename, same V4 operator path as the agent's api.node) ---------- */
export function useCanvasChannel({
  store,
  getLatest,
  set,
  onToast,
  openTab,
  exam,
  hasKey,
  providerName,
  onOpenSettings,
  agent,
  openConcept,
  startGenerateClassroom,
  goalSubtreeSize,
  setPendingDelete,
  setPendingExamDelete,
  setExamDeleteStage,
  pushUndo,
}: CanvasChannelDeps) {
  const generateTeachingDoc = useCallback(
    (targetNode: KnowledgeNode, hint?: string) => {
      if (!hasKey) {
        onToast(t('Generating lesson material needs AI: set the API key for "{0}" in Settings first', providerName))
        onOpenSettings()
        return
      }
      const s = getLatest()
      let convId = resolveDisplayedConversation(s, targetNode.goalId)
      if (!convId) {
        const { store: nextStore, conversation } = addConversation(s, targetNode.goalId)
        set(nextStore)
        convId = conversation.id
      }
      // hint is the intent context from the initiator (e.g. which goal item on the structure canvas to land on); it rides into the model this round
      agent.runWorkflow('teach-node', {
        target: { goalId: targetNode.goalId, nodeId: targetNode.id, conversationId: convId },
        viaGroup: true,
        hint,
        claimNodeId: targetNode.id,
        params: { target: targetNode.id },
      })
      onToast(t('Started generating lesson material for "{0}"', targetNode.title))
    },
    [hasKey, providerName, onToast, onOpenSettings, getLatest, set, agent],
  )

  /**
   * The 'generate teaching doc' callback handed to the body area — its **identity
   * must be stable**.
   *
   * DocPane / NodeNote / DocBody are all memoized, and DocBody's comparator
   * explicitly compares this prop. Creating a closure fresh in the render
   * (`() => generateTeachingDoc(node)`) makes the comparison always unequal, so
   * every workspace render — including each agent streaming hop — re-renders the
   * whole current body tree. The real implementation depends on volatile objects
   * such as agent and is bound to be new every round; here we forward through a
   * ref, handing props only the 'stable shell layer', while on click we still
   * read the latest implementation.
   */
  const generateDocRef = useRef(generateTeachingDoc)
  generateDocRef.current = generateTeachingDoc
  const requestGenerateDoc = useCallback(
    (n: KnowledgeNode) => generateDocRef.current(n),
    [],
  )

  /**
   * Structure changed: swap the whole thing in (v2 keeps only the coordinate
   * table). What counts as 'worth keeping' is decided by mergeStructure — a
   * coordinate table that is empty but holds a flag / a selected view must not
   * be deleted as an empty shell.
   */
  const updateStructure = useCallback(
    (goalId: string, next: StructureMap) => {
      const s = getLatest()
      set({ ...s, structure: mergeStructure(s.structure, goalId, next) })
    },
    [getLatest, set],
  )

  /**
   * Clear a card's new-node marker: only flip this boolean, leave content, title,
   * and updatedAt alone. Manual tap still clears it immediately; the automatic
   * path is called in batch by StructOverlay on close — during browsing, any card
   * that entered the visible area counts as viewed once the window closes. The
   * canvas auto-selects a node when it is created, so 'selected' must not be
   * treated as 'the user has viewed it'.
   */
  const markNodeSeen = useCallback(
    (nodeUuid: string) => {
      const s = getLatest()
      const next = markNodeSeenInStore(s, nodeUuid)
      if (next !== s) set(next)
    },
    [getLatest, set],
  )

  /**
   * Used when a note node is dragged out of the structure canvas: create a **real
   * empty note** and hand the name back.
   *
   * Unlike the sidebar's 'new note', this does **not open a tab** — the user wants
   * the card on the graph first, and opens it by clicking the title when they want
   * to write. A note needs no context, so this step is purely local and
   * synchronous.
   */
  /*
   * Canvas channel (V4): create / delete / connect / rename go through the same
   * `learn/v4` operator path as the agent's api.node (projected back to LearnStore
   * via bridge). The canvas no longer holds any state that 'exists only on the
   * graph'; on deletion also remove the entry from the coordinate table (do not
   * leave a dead key).
   */
  const ops = useMemo(() => canvasNodeOps({ getLatest, set }), [getLatest, set])

  const dropPositionOf = useCallback(
    (uuid: string) => {
      const s = getLatest()
      if (!s.structure) return
      const structure = { ...s.structure }
      let touched = false
      for (const [gid, map] of Object.entries(structure)) {
        if (!(uuid in map.positions)) continue
        const { [uuid]: _drop, ...rest } = map.positions
        structure[gid] = { ...map, positions: rest }
        touched = true
      }
      if (touched) set({ ...s, structure })
    },
    [getLatest, set],
  )

  /**
   * When dragged out from the explorer's secondary 'files' item, **write the real
   * file into files/** first, then create the node.
   *
   * Previously an empty file card landed first and the user clicked 'create file'
   * again; the user explicitly asked that dropping creates the file. This step is
   * asynchronous (disk write), so it is a separate channel and does not change
   * onCreateNode's synchronous contract.
   */
  const canvasCreateFilePreset = useCallback(
    async (
      preset: PalettePreset,
      under: string | null,
    ): Promise<{ uuid: string; title?: string; toast?: string } | { error: string }> => {
      const s = getLatest()
      const goalId = s.nodes[under ?? '']?.goalId ?? s.activeGoalId ?? ''
      if (!goalId) return { error: t('No learning goal yet; cannot create file') }

      let title = ''
      let url = ''
      let data: Record<string, unknown> = {}
      try {
        if (preset === 'word') {
          title = 'Untitled.docx'
          const bin = atob(EMPTY_DOCX_BASE64)
          const bytes = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          const made = await createGoalFile(
            s,
            goalId,
            title,
            bytes,
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          )
          if ('error' in made) return { error: made.error }
          title = made.fileName
          url = made.url
          data = { contentEmpty: true }
        } else if (preset === 'exam' || preset === 'openbook') {
          const openBook = preset === 'openbook'
          const examKind = openBook ? 'openbook' : 'quiz'
          title = t(openBook ? 'Untitled open-book exam' : 'Untitled exam')
          const made = await createExamFile(s, goalId, title, {
            examKind,
            level: 'medium',
            minutes: 0,
            questions: [],
          })
          if ('error' in made) return { error: made.error }
          // An exam's real filename carries a short suffix to avoid collisions, but the card title stays human-readable; the path row shows the actual .exam.xml / .open.exam.xml
          title = t(openBook ? 'Untitled open-book exam' : 'Untitled exam')
          url = made.url
          data = {
            viewer: 'exam',
            exam: { examKind, level: 'medium', minutes: 0, questions: [], attempts: [] },
            viewerMeta: { questions: 0, attempts: 0, examKind, level: 'medium', minutes: 0 },
          }
        } else {
          const spec =
            preset === 'superdoc'
              ? { title: t('New super document'), file: `${t('New super document')}.html`, mime: 'text/html;charset=utf-8', content: '' }
              : preset === 'classroom'
                ? { title: t('New classroom'), file: `${t('New classroom')}.lesson.xml`, mime: 'application/xml', content: '' }
                : preset === 'markdown'
                  ? { title: t('Untitled.md'), file: t('Untitled.md'), mime: 'text/markdown;charset=utf-8', content: '' }
                  : preset === 'tex'
                    ? { title: t('Untitled.tex'), file: t('Untitled.tex'), mime: 'text/x-tex;charset=utf-8', content: '' }
                    : { title: t('Untitled.txt'), file: t('Untitled.txt'), mime: 'text/plain;charset=utf-8', content: '' }
          const content =
            preset === 'superdoc'
              ? emptySuperdocHtml(spec.title)
              : preset === 'classroom'
                ? emptyLessonXml(spec.title)
                : spec.content
          const made = await createGoalTextFile(s, goalId, spec.file, content, spec.mime)
          if ('error' in made) return { error: made.error }
          // Structural files keep a human-readable card title (no extension); the real path row carries the suffix.
          title = preset === 'superdoc' || preset === 'classroom' ? spec.title : made.fileName
          url = made.url
          if (preset === 'superdoc') {
            // An empty-shell body has only <head> + empty <body>; the whole HTML length must not be treated as content length
            data = { viewer: 'superdoc', viewerMeta: { chars: 0 } }
          } else if (preset === 'classroom') {
            data = { viewer: 'classroom', viewerMeta: { scenes: 0 } }
          } else {
            // Empty shell for plain text / Word: the card shows 'content generation' based on this; set false once the body is written
            data = { contentEmpty: content.trim().length === 0 }
          }
        }
      } catch (err) {
        console.error('Failed to create preset file', err)
        return { error: t('Failed to create file') }
      }

      const created = ops.create('file', under, {
        title,
        data: {
          fileKind: 'local',
          url,
          pathBound: true,
          manualPath: false,
          ...data,
        },
      })
      if ('error' in created) return { error: created.error }
      return {
        uuid: created.uuid,
        title: created.title,
        toast:
          preset === 'openbook'
            ? t('Open-book paper "{0}" created: open it and let the AI write fill-in questions from your materials', created.title || title)
            : preset === 'exam'
              ? t('Created exam file "{0}": click "Generate exam" on the card to have AI write questions', created.title || title)
              : t('Created file "{0}"', created.title || title),
      }
    },
    [getLatest, ops],
  )

  const canvasCreateNode = useCallback(
    (kind: NodeKind, under: string | null, _pos?: { x: number; y: number }, extra?: Record<string, unknown>) =>
      ops.create(kind, under, extra),
    [ops],
  )

  /**
   * The canvas trash is the **user's** delete channel, sharing the same 'delete
   * only whom' set with the service-side agent channel: outline card deletion =
   * clear the plan (the document and its children stay); exam cards go through
   * **the user's own two-step confirm** (same path as the exam list: list what
   * will be removed together → second confirm → undoable); one currently being
   * taken blocks first; everything else goes through the unified service (the
   * document deletes only itself, downstream severed into orphans).
   */
  const canvasDeleteNode = useCallback(
    (uuid: string) => {
      const latest = getLatest()
      const rec = examRecordOf(latest, uuid)
      const target = rec ? toExam(latest, rec) : null
      if (target) {
        if (exam.live && exam.live.examId === uuid) {
          onToast(t('An exam is already in progress — finish or abandon it first'))
          return { ok: true as const }
        }
        setPendingExamDelete(target)
        setExamDeleteStage(examAttempted(target) ? 'warn' : 'final')
        return { ok: true as const }
      }
      // Node first: even if the id collides with a goal, 'delete this card' must not escalate to 'delete the whole course'
      const goal = getLatest().nodes[uuid] ? undefined : getLatest().goals.find((g) => g.id === uuid)
      if (goal) {
        const node = goal.rootNodeId ? nodeById(getLatest(), goal.rootNodeId) : null
        const title = goal.title || goal.question || node?.title || uuid
        setPendingDelete({ nodeId: goal.id, title, kind: 'goal', count: goalSubtreeSize(goal.id) })
        return { ok: true as const }
      }
      // Stock the snapshot from the moment before deletion; push onto the stack only after the operator truly deletes successfully, avoiding 'delete failed but an extra entry in the undo stack'
      const entry = captureCanvasDelete(getLatest(), uuid)
      const r = ops.delete(uuid)
      if ('ok' in r && r.ok) {
        if (entry) pushUndo(entry)
        dropPositionOf(uuid)
      }
      return r
    },
    [getLatest, ops, dropPositionOf, onToast, exam.live, setPendingExamDelete, setExamDeleteStage, setPendingDelete, goalSubtreeSize, pushUndo],
  )

  const canvasConnect = useCallback(
    (fromUuid: string, toUuid: string) => ops.connect(fromUuid, toUuid),
    [ops],
  )

  const canvasDisconnect = useCallback(
    (fromUuid: string, toUuid: string) => ops.disconnect(fromUuid, toUuid),
    [ops],
  )

  const canvasAddToGroup = useCallback(
    (groupUuid: string, memberUuid: string) => {
      const r = ops.addToGroup(groupUuid, memberUuid)
      if ('error' in r) onToast(r.error)
      return r
    },
    [ops, onToast],
  )

  const canvasRemoveFromGroup = useCallback(
    (groupUuid: string, memberUuid: string) => {
      const r = ops.removeFromGroup(groupUuid, memberUuid)
      if ('error' in r) onToast(r.error)
      return r
    },
    [ops, onToast],
  )

  const canvasRenameNote = useCallback(
    (noteUuid: string, to: string) => ops.renameNote(noteUuid, to),
    [ops],
  )

  /**
   * Attach an empty document with a title under a node (unified channel): create's
   * same-goal dedup makes the same title always point to the same entity; create
   * only the entity, no body — the body is handed to AI by 'generate document'.
   */
  const createChildDoc = useCallback(
    (ownerNodeId: string, title: string): string | null =>
      ops.createChildDoc(ownerNodeId, title),
    [ops],
  )

  /** 'Generate document' on the empty document card: reuse the same path as the button in the body area; hint carries the canvas-side intent */
  const generateDocForNode = useCallback(
    (nodeId: string, hint?: string) => {
      const n = nodeById(getLatest(), nodeId)
      if (n) generateDocRef.current(n, hint)
    },
    [getLatest],
  )

  /**
   * 'Content generation' for an empty file shell: do not compose content locally;
   * post the task **to the group chat** and @ the corresponding agent. The agent
   * first reads the content-generation skill reference, then writes back to **the same
   * file**; when role details are unavailable it dispatches along api.work to
   * work — no second generator is built on the canvas side.
   */
  const generateFileContent = useCallback(
    (nodeUuid: string) => {
      if (!hasKey) {
        onToast(t('Content generation needs AI: set the API key for "{0}" in Settings first', providerName))
        onOpenSettings()
        return
      }
      const s = getLatest()
      const node = getNodeOfKind(s, nodeUuid, 'file')
      if (!node) {
        onToast(t('This file node no longer exists'))
        return
      }
      const specId = fileContentSpecIdOfNode(node)
      const spec = specId ? getFileContentSpec(specId) : null
      if (!specId || !spec) {
        onToast(t('No content generation spec for this file type; edit manually or choose another type'))
        return
      }
      if (!isFileContentEmpty(node)) {
        onToast(t('This file already has content; no need to generate'))
        return
      }
      const role = fileContentAgentOf(specId)
      // Bring along the nearest real-document ancestor, so the agent need not guess the source from the classroom / file shell's parentId.
      const sourceDoc = findUpstreamDoc(s, node.id)
      agent.runWorkflow('file-content', {
        nodeId: node.id,
        claimNodeId: node.id,
        params: {
          spec: specId,
          node: node.id,
          url: node.data.url ?? '',
          doc: sourceDoc?.id ?? 'none',
        },
        dispatchAgent: role,
      })
      onToast(
        t(
          'Posted content generation task for "{0}" to group chat, @{1}',
          spec.label,
          defaultAgentNameOf(role),
        ),
      )
    },
    [agent, getLatest, hasKey, onOpenSettings, onToast, providerName, set],
  )

  const syncExamFile = useCallback(
    async (nodeUuid: string): Promise<LearnStore | null> => {
      const r = await withFileSyncLock(nodeUuid, () => syncExamFileNode(getLatest(), nodeUuid))
      if (!r.ok) {
        onToast(t('Exam parsing failed: {0}', r.error))
        return null
      }
      if (r.changed) {
        const rebased = rebaseSyncedNode(getLatest(), r.store, nodeUuid)
        if (rebased) set(rebased)
      }
      return r.store
    },
    [getLatest, onToast, set],
  )

  /** Unified canvas channel (one stable object: OutlinePane freezes comparison by referential equality) */
  const canvasChannel = useMemo(
    () => ({
      onCreateNode: canvasCreateNode,
      onCreateFilePreset: canvasCreateFilePreset,
      onDeleteNode: canvasDeleteNode,
      onConnect: canvasConnect,
      onDisconnect: canvasDisconnect,
      onAddToGroup: canvasAddToGroup,
      onRemoveFromGroup: canvasRemoveFromGroup,
      onReorderGroupMember: (groupId: string, memberId: string, toIndex: number) =>
        ops.reorderGroupMember(groupId, memberId, toIndex),
      onCreateChildDoc: createChildDoc,
      onRenameNote: canvasRenameNote,
      onRenameNode: (nodeId: string, title: string) => ops.renameNode(nodeId, title),
      onGenerateDoc: generateDocForNode,
      // The learn list below a topology document card's body: same landing as the link in the body, fixed to this card
      onLearnConcept: (nodeId: string, term: string, hint?: string, at?: string) =>
        openConcept(nodeId, term, { hint, at, rewriteLink: false }),
      onGenerateFileContent: generateFileContent,
      onSyncExamFile: syncExamFile,
      // Video card binding / opening: binding goes through the node's editContent (same path as the agent acting), opening goes through openTab's group linkage
      onBindVideo: (nodeUuid: string, videoId: string | null) => ops.bindVideo(nodeUuid, videoId),
      // Project card path declaration: also goes through the node object's editContent (same path as the agent); the spelling is stated by the path
      // itself (drive letter / leading / = absolute). After saving succeeds, create **the still-missing directories** — relative paths
      // first use the most common scenario is creating a new project directory; skip when no root can be resolved (e.g. data root not ready),
      // the main process explains the reason clearly on first read/write.
      onSetProjectPath: async (nodeUuid: string, path: string) => {
        const r = ops.setProjectPath(nodeUuid, path)
        if ('error' in r) return r
        const rec = getNodeOfKind(getLatest(), nodeUuid, 'directory')
        const entity = rec ? { ...rec.data, id: rec.id, title: rec.title, goalId: rec.goalId } : null
        const root = entity ? resolveProjectRoot(getLatest(), entity as never) : null
        if (root) {
          try {
            await native().projectFs({ op: 'mkdir', roots: [root], path: root })
          } catch {
            // Failure to create does not block saving: both on the card and on first read/write there is a clear message
          }
        }
        return r
      },
      // Clicking a file in the project card's directory tree: opens a local file tab (TabRef.local recognizes the disk absolute path)
      onOpenProjectFile: (absPath: string) => {
        const name = absPath.split(/[\\/]/).pop() || absPath
        openTab({ kind: 'local', path: absPath, title: name })
      },
      onBindFile: (nodeUuid: string, patch: { fileKind?: FileNodeKind; url?: string; title?: string; pathBound?: boolean; manualPath?: boolean }) =>
        ops.bindFile(nodeUuid, patch),
      onMarkNodeSeen: markNodeSeen,
      /*
       * The web card pending binding (the one dragged out from the top node list)
       * writes the address into the node: write it only this once; afterward
       * validateUpdate locks it. Address normalization uses the same rules as file
       * nodes (normalizeWebInput).
       */
      onBindWebUrl: (nodeUuid: string, raw: string) => {
        const url = normalizeWebInput(raw)
        if (!url) return { error: t('Not a valid address: an http(s) URL is required') }
        const r = updateWebNode(store, nodeUuid, { url })
        if ('error' in r) return { error: r.error }
        set(r.store)
        onToast(t('Web card linked: opening it will fill in title, logo, and screenshot'))
        return { ok: true as const }
      },
      onOpenFileNode: (nodeUuid: string) => {
        /*
         * Web cards (kind:'web') are a separate branch: there is no 'bind file' concept;
         * the url lives on the node. Wire it with fileNodeId (not cacheNodeId) — what
         * is opened from the canvas is 'this page of the node', so tabKey is
         * `w:fn:<id>`: opening the same card twice reuses the same tab.
         */
        const webEntity = getNodeOfKind(store, nodeUuid, 'web')
        if (webEntity) {
          // Pending binding (no address yet): do not open an empty page, state it plainly
          if (!webEntity.data.url) {
            onToast(t('This web card has no address: fill one in on the card first'))
            return
          }
          openTab({
            kind: 'web',
            url: webEntity.data.url,
            key: 'fn_' + webEntity.id,
            fileNodeId: webEntity.id,
            goalId: webEntity.goalId,
          })
          return
        }
        const liveStore = getLatest()
        const fileEntity = getNodeOfKind(liveStore, nodeUuid, 'file')
        if (!fileEntity) {
          onToast(t('This file node no longer exists'))
          return
        }
        if (!fileEntity.data.url) {
          onToast(t('This file node has no file or URL bound yet'))
          return
        }
        /*
         * A manually dragged-out file card: the path is 'confirmed' into the bound
         * state only the moment the title is clicked to open. Set true first, then
         * open; on screen the input collapses; if the path becomes invalid, the open
         * / validation failure below still exposes the editable input on the card
         * again.
         */
        if (fileEntity.data.pathBound !== true) {
          const marked = ops.bindFile(nodeUuid, { pathBound: true })
          if ('error' in marked) {
            onToast(marked.error)
            return
          }
        }
        if (fileEntity.data.fileKind === 'web') {
          openTab({
            kind: 'web',
            url: fileEntity.data.url,
            key: 'fn_' + fileEntity.id,
            fileNodeId: fileEntity.id,
            goalId: fileEntity.goalId,
          })
          return
        }
        // Viewer files (superdoc / classroom / exam) open their own read-only viewer tab; exam's
        // sticky top-bar "开考" button enters the standalone exam window
        // Before opening, confirm the copy really is in goals/{id}/files or the referenced workspace: old nodes may have written only the card without copying
        const latestStore = getLatest()
        const latestFile = getNodeOfKind(latestStore, nodeUuid, 'file') ?? fileEntity
        const fileNameFromUrl = fileNameFromPath(latestFile.data.url)
        void (async () => {
          const copy = await ensureFileNodeCopy(latestStore, latestFile)
          if ('error' in copy) {
            onToast(copy.error)
            return
          }
          if (copy.store !== latestStore) {
            const live = getLatest()
            const rebased = live.nodes[latestFile.id]
              ? rebaseSyncedNode(live, copy.store, latestFile.id)
              : null
            if (rebased) set(rebased)
          }
          if (latestFile.data.viewer === 'superdoc') {
            openTab({ kind: 'super', nodeId: latestFile.id })
            return
          }
          if (latestFile.data.viewer === 'classroom') {
            openTab({ kind: 'classroom', nodeId: latestFile.id, goalId: latestFile.goalId })
            return
          }
          if (latestFile.data.viewer === 'exam' || /\.exam\.xml$/i.test(latestFile.data.url ?? '')) {
            openTab({ kind: 'exam', nodeId: latestFile.id })
            return
          }
          // Ordinary files (including HTML): title opens the source file
          openTab({
            kind: 'local',
            path: copy.absPath,
            title: latestFile.title || fileNameFromUrl,
            fileNodeId: latestFile.id,
            goalId: latestFile.goalId,
          })
        })()
      },
      onOpenVideo: (videoId: string) => openTab({ kind: 'video', videoId }),
      onOpenClassroom: (classroomId: string) => {
        openTab({
          kind: 'classroom',
          nodeId: classroomId,
          goalId: store.activeGoalId ?? undefined,
        })
      },
      onOpenVideoNode: (videoNodeUuid: string) => {
        const vNode = getNodeOfKind(store, videoNodeUuid, 'video')
        if (!vNode) {
          onToast(t('This video node no longer exists'))
          return
        }
        openTab({
          kind: 'video',
          nodeId: vNode.id,
          videoId: vNode.data.videoId ?? undefined,
          goalId: vNode.goalId,
        })
      },
      onUpdateVideoNode: (nodeUuid: string, patch: { input?: string; title?: string; titleCustomized?: boolean }) =>
        ops.updateVideoNode(nodeUuid, patch),
      onGenerateClassroom: (classroomUuid: string) => startGenerateClassroom(classroomUuid),
    }),
    [canvasCreateNode, canvasCreateFilePreset, canvasDeleteNode, canvasConnect, canvasDisconnect, createChildDoc, canvasRenameNote, generateDocForNode, generateFileContent, syncExamFile, startGenerateClassroom, markNodeSeen, ops, openTab, getLatest, set, store, onToast, openConcept],
  )

  return { requestGenerateDoc, updateStructure, canvasChannel }
}
