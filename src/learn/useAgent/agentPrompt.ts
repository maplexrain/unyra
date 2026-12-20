/**
 * Entry assembly for one useAgent turn (moved verbatim out of useAgent.ts): glue this
 * turn's user message and every perception injection that should be sent into the
 * conversation — Agent strategy, user profile.
 *
 * Common discipline (each module's top has details): dynamic supplies go into the
 * system prompt or as **one hidden message inserted mid-history**, placed before this
 * turn's user message, appended only at the tail — the earlier prefix still hits the
 * server cache; one injection of each kind per conversation (live messages carry a
 * digest / identity mark, a change naturally re-supplies as a new id), and it is
 * auto-supplied back after being compacted away (retired).
 */

import type { ChannelStamp, Conversation, ConversationMessage, MessageFile, MessageImage, MessageQuote } from '../../agent/types'
import { CONTENT_VOICES, profileOf, type AgentVoice } from '../../agent/agentProfile'
import { loadAgentSettings, type AgentSettings } from '../../agent/settings'
import { buildPromptFileSystem } from '../ai/promptFiles'
import {
  agentStrategyMessage,
  strategyDigestOf,
  strategyPromptOf,
} from '../../agent/strategy'
import { needsUserInfoAnnounce, userInfoMessage } from '../../agent/userInfo'
import { skillIndexSection, touchAgentSkills } from '../../agent/skillStore'
import { activeProfile } from '../../user/store'

/**
 * Assemble this turn's entry: saved attachments + this turn's user message + every
 * perception injection, glued into the conversation together (the in-flight marker
 * is attached here). Returns the updated conversation (the caller handles persist and
 * naming), the agent settings fetched now (tool assembly still needs it for the
 * capability-surface config), and the fixed system prompt.
 */
export function assembleTurnEntry(io: {
  /** Trimmed user input */
  trimmed: string
  hidden: boolean
  mark?: string
  wfParams?: Record<string, string | number>
  context?: string
  quote?: MessageQuote
  attached: { images: MessageImage[]; files: MessageFile[]; error?: string }
  /** Fixed id for this turn's reply: the in-flight marker and the streaming slot both claim by it */
  assistantId: string
  /**
   * Which voice speaks this turn (agent team division): decides the system prompt
   * (buildVoiceSystem) and the scope of each perception injection. Default = mentor
   * (zero change for old callers).
   */
  voice?: AgentVoice
  /** Target conversation (the loaded copy; an empty one the caller made on the spot if absent) */
  conv: Conversation
  /** Which channel this user message came from (history supplements source / timestamp in model context from this) */
  channel?: ChannelStamp
  /** This turn is the compact / manual-compression round: only then is `<compaction_rules>` injected into the role prompt */
  compactTurn?: boolean
}): { conv: Conversation; agentSettings: AgentSettings; teacherSystem: string } {
  const { trimmed, hidden, mark, wfParams, context, quote, attached, assistantId } = io
  const voice = io.voice ?? 'tutor'
  /** Content-generation voice (mentor / exam author / designer): injects the learner profile */
  const isContent = CONTENT_VOICES.has(voice)
  let conv = io.conv
  /**
   * **Node context is no longer auto-injected** (2026-10-23 architecture decision): the
   * "current learning goal / goal plan / current node / write target" lines used to be
   * glued into the message every turn — it is content that **changes every turn** with
   * node and progress, belongs to neither side (neither a fixed prompt nor this turn's
   * instruction), and pads a big block in front of the first instruction of a new
   * conversation, covering the instruction itself. Now:
   * - The sandbox's "current node" semantics stay (doc.write / outline.write
   *   omitting path land on target.nodeId, resolved by the host, the model need not
   *   know the path);
   * - When the model needs goal / node / plan state, it **looks it up itself**:
   *   api.node.list() (receipt carries current and all nodes), node object content;
   * - The caller's **this-turn parameters** that truly go to the model (canvas
   *   goal-item landing, selection position) still go through the context parameter —
   *   that is part of the instruction, not changing background.
   */
  const extraContext = context?.trim()
  const userMsg: ConversationMessage = {
    id: crypto.randomUUID(),
    role: 'user',
    parts: [{ type: 'text', text: trimmed }],
    ts: Date.now(),
    hidden,
    ...(io.channel ? { channel: io.channel } : {}),
    ...(io.channel?.delivery ? { delivery: io.channel.delivery } : {}),
    /*
     * A hidden turn with a mark is a **workflow instruction** (runWorkflow passes the
     * workflow name as mark; the same for the actions in runHidden): the UI draws a
     * divider bar, and the locate bar gives it an anchor. Prompt injections (Agent
     * strategy / module) carry their own inject: 'prompt' and do not go through here —
     * the two used to share one divider bar, and several injected at once would overflow
     * that line (see agent/messageKind).
     */
    ...(hidden && mark ? { mark, inject: 'instruction' as const } : {}),
    // Workflow startup args: when the UI divider bar expands it draws the args row and highlights the corresponding text in the instruction
    ...(hidden && mark && wfParams ? { wfParams } : {}),
    // Carries only this-turn args given by the caller (selection position / canvas intent); node background is no longer auto-injected (see note above)
    ...(extraContext ? { context: extraContext } : {}),
    ...(quote ? { quote } : {}),
    ...(attached.images.length ? { images: attached.images } : {}),
    ...(attached.files.length ? { files: attached.files } : {}),
  }
  const agentSettings = loadAgentSettings()
  /** External agents take prompt and strategy by their own entity id; built-in role by voice id */
  const promptAgentId = (conv.agentId ?? voice) as typeof voice
  const agentProfile = profileOf(agentSettings, promptAgentId)
  const roleStrategyDigest = strategyDigestOf(agentProfile, 'role')
  const workStrategyDigest = strategyDigestOf(agentProfile, 'work')
  /*
   * The system prompt is no longer fixed: it is assembled fresh each turn from the
   * current prompt file order and current strategy; after the user adjusts, it takes
   * effect next turn. The cost: system prompt changes invalidate the server prefix
   * cache — an intentional trade.
   */
  /*
   * The role layer also carries a **lightweight skill index**: only id / name / alias
   * / short description, so role knows "which work this job can be dispatched to", but
   * the SKILL.md body is not stuffed into role. A rescan is run along the way, so a
   * directory the user just put in skills/ is not invisible all next turn (non-blocking
   * for this turn).
   */
  touchAgentSkills()
  const teacherSystem = [
    buildPromptFileSystem(promptAgentId, 'role', agentSettings.promptFiles, agentProfile.prompts ?? [], undefined, {
      compactTurn: io.compactTurn !== false,
    }),
    strategyPromptOf(agentProfile, 'role'),
    skillIndexSection(promptAgentId),
  ]
    .filter(Boolean)
    .join('\n\n')
  /*
   * Strategy switch: the first conversation records only the summary (the system prompt
   * already carries the current strategy), no extra message; afterward, only when the
   * summary changes, append one hidden assistant message — affects new history only,
   * existing context is not rewritten.
   */
  const prevRoleStrategy = conv.strategyDigests?.role
  const prevWorkStrategy = conv.strategyDigests?.work
  const roleChanged = !!prevRoleStrategy && prevRoleStrategy !== roleStrategyDigest
  const workChanged = !!prevWorkStrategy && prevWorkStrategy !== workStrategyDigest
  const strategyAnnouncer = [
    ...(roleChanged
      ? [agentStrategyMessage(agentProfile, 'role', Date.now(), crypto.randomUUID())]
      : []),
    ...(workChanged
      ? [agentStrategyMessage(agentProfile, 'work', Date.now(), crypto.randomUUID())]
      : []),
  ].filter((m): m is ConversationMessage => !!m)

  /** The user profile goes only to the content-generation voice: producing content for learners needs fitting this person */
  const userInfoAnnouncer =
    isContent && needsUserInfoAnnounce(conv.messages)
      ? [userInfoMessage(activeProfile(), Date.now(), crypto.randomUUID())]
      : []

  conv = {
    ...conv,
    messages: [
      ...conv.messages,
      ...strategyAnnouncer,
      ...userInfoAnnouncer,
      userMsg,
    ],
    strategyDigests: {
      ...(roleStrategyDigest ? { role: roleStrategyDigest } : {}),
      ...(workStrategyDigest ? { work: workStrategyDigest } : {}),
    },
    updatedAt: Date.now(),
    // In-flight marker: if this turn did not close (process killed), load recovery finds this reply from it (see learn/agent/inflight)
    inflight: { messageId: assistantId, startedAt: Date.now() },
  }
  return { conv, agentSettings, teacherSystem }
}
