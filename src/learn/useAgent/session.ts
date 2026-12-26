/**
 * Session-level side effects of useAgent: session persistence (persist), naming, and the work
 * manager.
 *
 * One work manager per role conversation, surviving across turns: work the role creates/sends
 * in a turn keeps running in the background; deliverables return to the role through the Work
 * channel (see learn/roleWork/dispatch).
 */
import { useCallback, useRef, type Dispatch, type SetStateAction } from 'react'
import type { Conversation, WorkSession } from '../../agent/types'
import { agentNameOf, baseVoiceOfAgent, profileOf, type AgentProfileId } from '../../agent/agentProfile'
import { loadAgentSettings } from '../../agent/settings'
import { createWorkManager, type WorkManager } from '../../agent/work/manager'
import { workCacheSession } from '../../ai/cacheSession'
import { loadImagesFor } from '../images'
import { loadAttachTexts } from '../agent/transfer'
import { buildPromptFileSystem } from '../ai/promptFiles'
import { strategyPromptOf } from '../../agent/strategy'
import { skillFrontmatterSection, touchAgentSkills } from '../../agent/skillStore'
import { conversationById } from '../v4/view'
import { generateConversationTitle, firstUserMessageText, namingSource } from '../title'
import { maybeAutoNameGoal } from '../goalTitle'
import type { LearnStore } from '../types'
import { conversationMessageById, inboundEnvelope, kindMarkOf, outboundEnvelope, peerOf, groupPeer, userPeer } from '../roleWork/channels'
import { activeOriginOf } from '../roleWork/origin'
import { deliverInbound } from '../roleWork/dispatch'
import { roleOfConversation } from '../roleWork/roles'
import { conversationLink } from '../roleWork/binding'
import { createWorkEventPublisher, type WorkRunSlot } from './workEventPublisher'
import { mergeWorks, markWorksUpdate } from '../store/staleGuard'
import { handoffPendingFor } from '../web/browserControl'
import { interactivePendingFor } from '../interactive/runtime'

/** Merge works / channels / group messages created concurrently by tools while a role turn streams stale snapshots. */
function mergeConcurrentConversation(cur: Conversation, incoming: Conversation): Conversation {
  const works = mergeWorks(cur.works, incoming.works, undefined)
  const channels = mergeChannelCollections(cur.channels, incoming.channels)
  return {
    ...incoming,
    ...(works ? { works } : {}),
    ...(channels ? { channels } : {}),
  }
}

function mergeChannelCollections<T extends { id?: string }>(cur: T[] | undefined, incoming: T[] | undefined): T[] | undefined {
  if (!cur?.length) return incoming
  if (!incoming?.length) return cur
  const map = new Map<string, T>()
  for (const item of cur) if (item.id) map.set(item.id, item)
  for (const item of incoming) {
    if (!item.id) continue
    const prev = map.get(item.id)
    if (!prev) {
      map.set(item.id, item)
      continue
    }
    const stamp = (v: T): number => Number((v as { updatedAt?: number; createdAt?: number; at?: number }).updatedAt ?? (v as { createdAt?: number }).createdAt ?? (v as { at?: number }).at ?? 0)
    if (stamp(item) > stamp(prev)) map.set(item.id, item)
  }
  // Keep current-only items first (in order), then any incoming items we did not have; if incoming is
  // the intended latest ordering (messages), prefer incoming order while retaining current-only entries.
  const ordered: T[] = []
  const seen = new Set<string>()
  for (const item of incoming) {
    if (!item.id) {
      ordered.push(item)
      continue
    }
    const picked = map.get(item.id) ?? item
    if (seen.has(item.id)) continue
    seen.add(item.id)
    ordered.push(picked)
  }
  for (const item of cur) {
    if (item.id && !seen.has(item.id)) {
      seen.add(item.id)
      ordered.push(map.get(item.id) ?? item)
    }
  }
  return ordered
}

export { workEventSlot } from './workEventPublisher'
export type { WorkRunSlot } from './workEventPublisher'

/** Whether this work handles a file-content task (workflow task, or a legacy content-generation message) */
function isFileContentWork(work?: WorkSession): boolean {
  if (!work) return false
  if (work.task?.workflowId === 'file-content') return true
  return work.messages.some((m) =>
    m.parts.some((part) => part.type === 'text' && /\[content generation\]/i.test(part.text)),
  )
}

/** Session persistence, naming, and the work manager */
export function useAgentSession(deps: {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  workManagersRef: { current: Map<string, WorkManager> }
  setWorkRuns: Dispatch<SetStateAction<WorkRunSlot[]>>
}) {
  const { getLatest, set, workManagersRef, setWorkRuns } = deps

  const persist = useCallback(
    (next: Conversation, opts?: { authoritativeWorks?: boolean }) => {
      const s = getLatest()
      const cur = s.conversations.find((c) => c.id === next.id)
      /*
       * Role streaming persists whole conversation snapshots captured before tool calls. Works,
       * channels and group messages created by tools during the turn live in the current store;
       * replacing with the stale snapshot would silently drop them (reported as work.create
       * receipt ok but work vanished). Merge those side-written collections instead of replacing.
       * The work manager's own setWorks writes are authoritative: its snapshot came from the
       * current store and may intentionally remove a work, so it must not be union-merged.
       */
      const merged = cur
        ? opts?.authoritativeWorks
          ? next
          : mergeConcurrentConversation(cur, next)
        : next
      const exists = !!cur
      const conversations = exists
        ? s.conversations.map((c) => (c.id === next.id ? merged : c))
        : [...s.conversations, next]
      set({ ...s, conversations })
    },
    [getLatest, set],
  )

  const namingRef = useRef(new Set<string>())
  const nameConversation = useCallback(
    (conv: Conversation) => {
      /*
       * Goal name and conversation name are two independent side paths: when the conversation
       * already has a title (e.g. restored from history), the goal may still be at "new
       * goal [n]", so it must not be skipped because of the early return on the first line.
       * Only the **first message actually spoken by the user** counts; hidden auto-start
       * instructions don't (otherwise names like "学习大纲" would be generated).
       */
      const first = firstUserMessageText(conv)
      if (first) {
        void maybeAutoNameGoal({
          getLatest,
          set,
          goalId: conv.goalId,
          text: first,
        })
      }

      if (conv.title || namingRef.current.has(conv.id)) return
      const goal = getLatest().goals.find((g) => g.id === conv.goalId)
      const source = namingSource(conv, goal?.question ?? '')
      if (!source) return
      namingRef.current.add(conv.id)
      void generateConversationTitle({ text: source })
        .then((title) => {
          const cur = conversationById(getLatest(), conv.id)
          if (!cur || cur.title) return
          persist({ ...cur, title })
        })
        .catch((err: unknown) => {
          console.warn('[agent] Failed to name the conversation', err)
        })
        .finally(() => namingRef.current.delete(conv.id))
    },
    [getLatest, persist, set],
  )

  const getOrCreateWorkManager = useCallback(
    (conversationId: string): WorkManager => {
      let m = workManagersRef.current.get(conversationId)
      if (!m) {
        const stored = conversationById(getLatest(), conversationId)
        const convAgent = roleOfConversation(stored)
        /** An external agent's session voice stays tutor, but profile / entity / workflow follow its own id */
        const externalId = stored?.agentId
        const roleId = baseVoiceOfAgent(externalId ?? convAgent, profileOf(loadAgentSettings(), externalId ?? convAgent))
        const roleName = agentNameOf(
          profileOf(loadAgentSettings(), externalId ?? convAgent),
          externalId ?? roleId,
        )
        const workEventPublisher = createWorkEventPublisher(setWorkRuns)
        m = createWorkManager({
          roleId,
          cacheSession: workCacheSession(externalId ?? roleId),
          external: !!externalId,
          roleName,
          roleConversationId: conversationId,
          goalId: stored?.goalId,
          // Parked on purpose while a browser handoff waits for the person (see browserControl)
          pauseRequested: () => handoffPendingFor(conversationId) || interactivePendingFor(conversationId),
          getWorks: () => conversationById(getLatest(), conversationId)?.works?.sessions ?? [],
          setWorks: (update) => {
            const cur = conversationById(getLatest(), conversationId)
            if (!cur) return
            const prevSessions = cur.works?.sessions ?? []
            const sessions = update(prevSessions)
            const marked = markWorksUpdate(prevSessions, sessions)
            persist({ ...cur, works: marked.length ? { sessions: marked } : undefined }, { authoritativeWorks: true })
          },
          buildSystem: (role, _apiAdditions, work) => {
            const s = loadAgentSettings()
            const entityId = (externalId ?? role) as AgentProfileId
            const profile = profileOf(s, entityId)
            // Reconcile along the way: the user may have just dropped in a skill directory; rescan in the background (non-blocking for this turn)
            touchAgentSkills()
            // After the strategy, inject the YAML frontmatter of the skills held by this agent (body does not enter context)
            const frontmatter = skillFrontmatterSection(entityId)
            // `<skill_rules>` only when skills are mounted; `<file_content_rules>` only on a file-content task
            const fileContent = isFileContentWork(work)
            return [
              buildPromptFileSystem(entityId, 'work', s.promptFiles, profile.prompts ?? [], undefined, {
                skills: !!frontmatter,
                fileContent,
              }),
              // The work layer strategy selected at the moment is injected at work init; every later new work takes the latest choice
              strategyPromptOf(profile, 'work'),
              frontmatter,
              /*
               * Own identity: a skill that must name files after its work (process-feedback self /
               * align reports) had no way to learn the id — the dispatch text never carried it.
               * Constant for the whole work session, so it does not disturb prompt caching.
               */
              work
                ? [
                    '<work_identity>',
                    'workId: ' + work.id,
                    'workName: ' + work.name,
                    'Use this workId verbatim when a skill asks to name files after the work; never invent an id.',
                    '</work_identity>',
                  ].join('\n')
                : '',
            ]
              .filter(Boolean)
              .join('\n\n')
          },
          loadAttachments: async (messages) => {
            const [images, files] = await Promise.all([loadImagesFor(messages), loadAttachTexts(messages)])
            return { images, files }
          },
          link: () => conversationLink(conversationId),
          /*
           * Dispatch origin context: Runtime binds it once here and persists it with
           * WorkSession.origin. When the work replies, it brings it back verbatim, so the role
           * always knows which channel to reply to — this is the machine-level guarantee that
           * replaces "guessing from the most recent inbound channel" (see roleWork/origin).
           */
          originOf: () => {
            const conv = conversationById(getLatest(), conversationId)
            const active = activeOriginOf(conv?.channels)
            const channel = active?.channel ?? conversationLink(conversationId)?.channel ?? 'user'
            if (channel === 'agent') {
              // Woken up by another role: this job is filling in for its capability; the result goes back to it, not into the user's view
              return {
                channel: 'agent' as const,
                replyMode: 'internal_assist' as const,
                ...(active?.delegatorRoleId ? { delegatorRoleId: active.delegatorRoleId } : {}),
                ...(active?.originMessageId ? { originMessageId: active.originMessageId } : {}),
              }
            }
            if (channel === 'group') {
              const peer = groupPeer()
              return {
                channel: 'group' as const,
                replyMode: active?.replyMode === 'internal_assist' ? ('internal_assist' as const) : ('user_facing' as const),
                peerId: peer.id,
                peerName: peer.name,
                ...(active?.originMessageId ? { originMessageId: active.originMessageId } : {}),
              }
            }
            const user = userPeer()
            return {
              channel: 'user' as const,
              replyMode: active?.replyMode === 'internal_assist' ? ('internal_assist' as const) : ('user_facing' as const),
              peerId: user.id,
              peerName: user.name,
              ...(active?.originMessageId ? { originMessageId: active.originMessageId } : {}),
            }
          },
          roleMessage: (messageId) =>
            conversationMessageById(conversationById(getLatest(), conversationId)?.messages ?? [], messageId),
          latestUserMessage: () => {
            const messages = conversationById(getLatest(), conversationId)?.messages ?? []
            for (let i = messages.length - 1; i >= 0; i -= 1) {
              const m = messages[i]
              if (!m || m.role !== 'user' || m.hidden) continue
              const kind = m.channel?.channel
              // Work/agent inbound: the current turn is not a user request, so do not attach older user text
              if (kind === 'work' || kind === 'agent') return null
              if (kind === 'group' || kind === 'user' || kind === undefined) return m
            }
            return null
          },
          appendOutbound: (work, text, meta) => {
            const cur = conversationById(getLatest(), conversationId)
            if (!cur) return
            const from = peerOf('agent', roleId, roleName)
            const to = peerOf('work', work.id, work.name)
            const envelope = outboundEnvelope({
              channel: 'work',
              from,
              to,
              text,
              ...(meta.quoteMessageId ? { quoteMessageId: meta.quoteMessageId } : {}),
              ...(meta.auto ? { auto: true } : {}),
              ...(meta.extra ? { extra: meta.extra } : {}),
            })
            persist({ ...cur, channels: [...(cur.channels ?? []), envelope].slice(-200), updatedAt: Date.now() })
          },
          deliverToRole: (work, text, meta) => {
            const from = peerOf('work', work.id, work.name)
            const to = peerOf('agent', work.roleId, roleName)
            const envelope = inboundEnvelope({
              channel: 'work',
              from,
              to,
              text,
              ...(meta.auto ? { auto: true } : {}),
              ...(meta.extra ? { extra: meta.extra } : {}),
              ...(meta.delivery ? { delivery: meta.delivery } : {}),
              ...(meta.kind ? { workKind: meta.kind } : {}),
              ...(meta.internalNotes ? { internalNotes: meta.internalNotes } : {}),
              ...(meta.originContext ? { originContext: meta.originContext } : {}),
            })
            deliverInbound(
              {
                conversationId: work.roleConversationId,
                role: work.roleId,
                text,
                stamp: {
                  channel: 'work',
                  from,
                  to,
                  ts: envelope.ts,
                  envelopeId: envelope.id,
                  ...(meta.delivery ? { delivery: meta.delivery } : {}),
                  /* Origin context and reply nature are both written into the origin stamp: every later judgment by the role relies on it */
                  ...(meta.originContext ? { originContext: meta.originContext } : {}),
                  ...(meta.kind ? { workKind: meta.kind } : {}),
                  ...(meta.originContext?.replyMode && meta.originContext.replyMode === 'internal_assist'
                    ? { replyMode: 'internal_assist' as const }
                    : {}),
                },
                envelopeId: envelope.id,
                ...(meta.delivery ? { delivery: meta.delivery } : {}),
                ...(meta.quoteMessageId ? { mark: kindMarkOf(meta.kind) } : {}),
              },
              envelope,
            )
          },
          onEvent: (workId, runId, e) => {
            workEventPublisher.onEvent(conversationId, workId, runId, e)
          },
          onRunEnd: (_workId, runId) => {
            workEventPublisher.finishRun(runId)
          },
        })
        workManagersRef.current.set(conversationId, m)
      }
      return m
    },
    [getLatest, persist, workManagersRef, setWorkRuns],
  )

  return { persist, nameConversation, getOrCreateWorkManager }
}
