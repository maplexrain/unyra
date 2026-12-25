/**
 * useAgent's **action entry** (moved verbatim from useAgent.ts): the "start a turn" entry points
 * the UI can invoke — send (message to the current conversation), runWorkflow (trigger a
 * workflow), compactNow (manual compact), autoTeach (auto open lecture after node creation),
 * runHidden (hidden instruction), and resumeInterrupted (continue an interrupted turn), plus
 * filling the two closing refs for auto-compaction / workflow dequeue.
 *
 * They all sit on runTurn (workflows and hidden instructions are also a runTurn, just hidden +
 * mark); closing points see the hook body and queue. Declaration order is guaranteed by the hook
 * body: these are called only after runTurn.
 */

import { useCallback, useEffect, useState } from 'react'
import type { ChannelStamp, MessageFile, MessageImage, MessageQuote, PendingFile, PendingImage } from '../../agent/types'
import type { AgentVoice } from '../../agent/agentProfile'
import { agentAvatarIdOf, defaultAgentNameOf, profileOf } from '../../agent/agentProfile'
import { loadAgentSettings } from '../../agent/settings'
import { systemClaimNodeInStore } from '../v4/claims'
import type { AgentRunTarget } from '../agent/sandboxOps'
import type { PromptModule } from '../ai/promptModules'
import { addConversation, conversationById, nodeById, resolveDisplayedConversation } from '../v4/view'
import { getAllNodes } from '../v4/selectors'
import { resolveRoleConversation, roleConversationId, roleOfConversation, ensureRoleConversation } from '../roleWork/roles'
import { findWorkflow, renderWorkflowInstruction, workflowModules, workflowPrep } from '../workflows'
import { appendGroupMessage } from '../groupChat'
import { groupPeer, inboundEnvelope, peerOf, userPeer } from '../roleWork/channels'
import { resolveWorkflowDispatch } from '../roleWork/workflowDispatch'
import { workflowDispatchText, workflowSkillOf, writeWorkflowRelay } from '../roleWork/workflowRelay'
import { native } from '../../lib/native'
import { CONTEXT_COMPRESSION_COMMAND, MIN_ACTIVE_MESSAGES, activeMessages } from '../compact'
import { t } from '../../i18n'
import type { LearnStore } from '../types'

/** Action entry points: send / workflow / compact / hidden instruction etc. (runTurn is passed in by the hook body) */
export function useAgentActions(deps: {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  goalId: string | null
  nodeId: string | null
  conversationId: string | null
  /** Whole "who is running" table (see slots): compactNow and resumeInterrupted block running conversations by it */
  running: Record<string, true>
  onNoticeRef: { current: ((message: string) => void) | undefined }
  pendingWfRef: { current: Map<string, Array<{ id: string; params?: Record<string, string | number> }>> }
  wfChainRef: { current: Map<string, number> }
  /** Trigger point for threshold-based auto-compaction (the ref itself is declared in the hook body; filled here only, see below) */
  autoCompactRef: { current: ((ratio: number) => void) | null }
  /** Dequeue point for wf.invoke (the ref itself is declared in the hook body; filled here only, see below) */
  wfDrainRef: { current: ((target: AgentRunTarget) => boolean) | null }
  runTurn: (
    target: AgentRunTarget,
    text: string,
    hidden?: boolean,
    context?: string,
    quote?: MessageQuote,
    pending?: PendingImage[],
    files?: PendingFile[],
    mark?: string,
    isCompactTurn?: boolean,
    modules?: PromptModule[],
    wfParams?: Record<string, string | number>,
    channel?: ChannelStamp,
    /** Attachment references already persisted (group chat / channel inbound; aligned with runTurn's same-named param) */
    known?: { images?: MessageImage[]; files?: MessageFile[] },
    /** Manual "compact" turn: no tools given, output a plain-body snapshot (see the hook's same-named param) */
    compressionMode?: boolean,
  ) => Promise<void>
}) {
  const { getLatest, set, goalId, nodeId, conversationId, running, onNoticeRef, pendingWfRef, wfChainRef, autoCompactRef, wfDrainRef, runTurn } = deps

  /**
   * Send a user message to the current conversation.
   * context enters the model context only, not shown in the bubble; images are image
   * attachments sent along with the message.
   * Params are an object rather than positional: there are three things carryable already,
   * positional args are too easy to pass in the wrong slot.
   */
  const send = useCallback(
    (
      text: string,
      opts?: {
        context?: string
        quote?: MessageQuote
        images?: PendingImage[]
        files?: PendingFile[]
        /** Source channel of this user message (written into the message; history adds source / timestamp from it) */
        channel?: ChannelStamp
        /**
         * Explicit target: each keepalive tab panel binds its own conversation — an input box in a
         * background tab must land on its own conversation segment, not borrow "the currently active
         * tab".
         */
        target?: AgentRunTarget
      },
    ) => {
      let t = opts?.target ?? null
      if (!t) {
        const s = getLatest()
        const effectiveGoalId = goalId ?? s.activeGoalId ?? null
        if (effectiveGoalId) {
          const effectiveConvId =
            (conversationId && conversationById(s, conversationId)?.goalId === effectiveGoalId
              ? conversationId
              : null) ?? resolveDisplayedConversation(s, effectiveGoalId)
          const effectiveNodeId =
            (nodeId && nodeById(s, nodeId)?.goalId === effectiveGoalId ? nodeId : null) ??
            (s.goals.find((g) => g.id === effectiveGoalId)?.rootNodeId || getAllNodes(s).find((n) => n.goalId === effectiveGoalId)?.id || null)

          if (effectiveConvId) {
            // The voice follows the conversation (agent team division): the currently displayed one may be a working conversation carrying another voice
            t = {
              goalId: effectiveGoalId,
              nodeId: effectiveNodeId || null,
              conversationId: effectiveConvId,
              voice: roleOfConversation(conversationById(s, effectiveConvId)) as AgentVoice,
            }
          }
        }
      }
      if (!t) return
      void runTurn(
        t,
        text,
        false,
        opts?.context,
        opts?.quote,
        opts?.images,
        opts?.files,
        undefined,
        false,
        undefined,
        undefined,
        opts?.channel,
      )
    },
    [goalId, nodeId, conversationId, runTurn, getLatest],
  )

  /**
   * Manual compact state slot (input area "More → Compact").
   *
   * Which segment is being compacted (null = not compacting): after keepalive multiple panels
   * each recognize their own. Block compaction while a run is going: that turn still writes a
   * reply into the conversation at its end; swapping the history midway leaves that turn's
   * result on an already-discarded history.
   */
  const [compactingConv, setCompactingConv] = useState<string | null>(null)

  /**
   * Trigger a workflow (built-in or registered). The instruction enters context whole as a **user
   * role** message (hidden message, with name as divider bar), not touching the system prompt —
   * this is the line between "workflow" and "prompt"; the registry stores the same semantics.
   *
   * target resolves **by node ownership** by default (same line as runHidden): the conversation
   * of the goal owning the node receives this instruction — after the agent panel was tabbed out,
   * "which mentor is in front" and "which mentor this belongs to" are two different things; the
   * current conversation is used directly only when the node belongs to its goal. Callers in the
   * "node just created, state not switched over yet" case like autoTeach pass an explicit target.
   *
   * The pre-trigger bell rings **only when prep says so** (see workflowPrep); the main panel no
   * longer switches here — after the agent panel was tabbed out, "which mentor is in front" is
   * decided by the user.
   *
   * External triggers go uniformly to the workflow dispatcher (learn/roleWork/workflowDispatch),
   * which assigns by claim relation; the dispatcher only schedules, does no workflow execution.
   */
  const runWorkflow = useCallback(
    (
      ref: string,
      opts?: {
        /** Which node this is aimed at (default = current node) */
        nodeId?: string
        /** Args for {{placeholders}} in the instruction (e.g. the title for recall, the type/level for paper generation) */
        params?: Record<string, string | number>
        /** Extra note entering context along with this instruction (e.g. the locating sentence in the outline) */
        hint?: string
        /** Explicit target: used when the node was just created and hook state has not caught up */
        target?: AgentRunTarget
        /**
         * role hint for legacy callers; **external workflows no longer use it to decide the carrier** —
         * assignment goes uniformly through `resolveWorkflowDispatch` by the global registry claim
         * relation. Only internal continuation with an explicit target stays in private chat.
         * compact takes no voice: compaction is a maintenance operation on the current conversation,
         * and does not go through the dispatcher either.
         */
        voice?: AgentVoice
        /** Attached image attachments */
        images?: PendingImage[]
        /** Attached file attachments */
        files?: PendingFile[]
        /** Explicitly request entry from group chat (an externally triggered workflow that carries a fixed target, e.g. error fix) */
        viaGroup?: boolean
        /** Explicit claiming Agent for workflows shared by multiple roles (e.g. file-content); honored only when it owns the workflow */
        dispatchAgent?: AgentVoice
        /**
         * Node this system-triggered workflow will write. Before dispatch the host claims it for
         * the dispatching agent, so a canvas button and a user message cannot race on one card.
         * Manual / agent-initiated writes must call api.node.claim themselves.
         */
        claimNodeId?: string
      },
    ) => {
      let target = opts?.target ?? null
      if (!target) {
        const s = getLatest()
        const targetNodeId = opts?.nodeId ?? nodeId ?? s.activeNodeId ?? null
        const targetNode = targetNodeId ? nodeById(s, targetNodeId) : null
        const targetGoalId = targetNode?.goalId ?? goalId ?? s.activeGoalId ?? null
        const nid =
          (targetNode && targetNode.goalId === targetGoalId ? targetNode.id : null) ??
          (nodeId && nodeById(s, nodeId)?.goalId === targetGoalId ? nodeId : null) ??
          (s.goals.find((g) => g.id === targetGoalId)?.rootNodeId || getAllNodes(s).find((n) => n.goalId === targetGoalId)?.id || null)

        if (targetGoalId && opts?.voice && opts.voice !== 'tutor') {
          // A legacy caller specified a role: land on its conversation first as the base target; the external trigger will then be
          // overridden by the workflow dispatcher to the Agent that actually claims this workflow.
          // (if none, give a deterministic id; first-turn startup persists it, see learn/roleWork/roles)
          target = {
            goalId: targetGoalId,
            nodeId: nid || null,
            conversationId:
              resolveRoleConversation(s, opts.voice, targetGoalId) ?? roleConversationId(targetGoalId, opts.voice),
            voice: opts.voice,
          }
        } else if (targetGoalId) {
          // An externally triggered workflow must prefer the currently displayed context (the mentor conversation being interacted with)
          const convId =
            (conversationId && conversationById(s, conversationId)?.goalId === targetGoalId
              ? conversationId
              : null) ?? resolveDisplayedConversation(s, targetGoalId)


          if (convId) {
            target = { goalId: targetGoalId, nodeId: nid || null, conversationId: convId }
          }
        }
      }
      if (!target) return
      const baseTarget = target
      const found = findWorkflow(getLatest(), baseTarget.goalId, ref)
      if (!found) {
        onNoticeRef.current?.(t('No workflow named "{0}" (see the list in Super Tutor settings)', ref))
        return
      }
      // Bell: ring once if workflowPrep says so (remind the user "the mentor has something to ask you")
      if (workflowPrep(found.prep).beep) {
        try {
          native().window.beep()
        } catch {
          // Test env has no native bridge: the reminder was "best effort" to begin with
        }
      }
      // Effort level applies globally once (global slider): chat turns and workflow turns share the level, never auto-flip (see learn/effortGuard).
      // Hand this turn's promise back to the caller: manual compaction needs to know "when this turn finishes" (see compactNow)
      /*
       * External entries (new goal / paper generation / grading / open lecture / super lab / web
       * research / gloss / outline guide…) go uniformly through the workflow dispatcher: first look
       * up the claimer in the global registry, then post a `@claimer` group flow entry, and hand
       * the same thing to that role as a hidden turn.
       *
       * Data does not travel inside the message any more: the startup data (params / node / hint)
       * is written into the goal-level relay under a unique `wf.*` name, and the message is one
       * natural sentence quoting that name. No workflow-instruction block, no `extra` payload —
       * the agent reads what it needs with api.relay.get.
       *
       * Internal continuation (wfDrain / manual compact) carries an explicit target, or belongs to
       * the compact maintenance turn, and runs the private-chat closed loop; it must not stuff a
       * message into the group unprompted. Entries externally triggered but with a fixed target (auto
       * open lecture, error fix) use opts.viaGroup to request entering the group explicitly — never
       * write the target role's mind directly or run the private chat.
       */
      const external = found.id !== 'compact' && (opts?.viaGroup ?? !opts?.target)
      /*
       * Workflow dispatcher: external triggers do not follow the voice passed by the caller; they
       * uniformly look up the claim relation in the global registry. The claimer is the carrier;
       * unregistered / unclaimed means an explicit refusal, never landing the work back on the
       * dispatcher itself to execute.
       */
      const dispatched = external ? resolveWorkflowDispatch(found.id, undefined, opts?.dispatchAgent) : null
      if (external && !dispatched) {
        onNoticeRef.current?.(t('Workflow "{0}" is not registered or has no owner, so it cannot be dispatched.', found.name))
        return
      }
      const groupVoice = dispatched?.agentId ?? opts?.voice ?? 'dispatcher'
      const viaGroup = external
      /*
       * System command (canvas "content generation" / concept child doc / outline…): claim the
       * written node for the agent that will do the work **before** the dispatch message goes out.
       * If another agent holds it, refuse the trigger instead of starting a losing race.
       */
      if (external && opts?.claimNodeId && dispatched) {
        const agentSettings = loadAgentSettings()
        const profile = profileOf(agentSettings, dispatched.agentId)
        const claim = systemClaimNodeInStore(getLatest(), opts.claimNodeId, {
          id: dispatched.agentId,
          name: defaultAgentNameOf(dispatched.agentId),
          voice: dispatched.agentId,
          avatarId: agentAvatarIdOf(profile, dispatched.agentId),
        })
        if (!claim.ok) {
          onNoticeRef.current?.(claim.error)
          return
        }
        if (claim.store !== getLatest()) set(claim.store)
      }
      if (viaGroup) {
        const latest = getLatest()
        const ensured = ensureRoleConversation(latest, groupVoice, baseTarget.goalId)
        if (ensured.store !== latest) set(ensured.store)
        const groupTarget = {
          ...baseTarget,
          conversationId: ensured.conversationId,
          voice: groupVoice,
        }
        const roleName = defaultAgentNameOf(groupVoice)
        // Startup data first: written under a unique relay name before anything is sent, so the
        // message can only ever quote a name that already exists.
        const relay = writeWorkflowRelay({
          store: getLatest(),
          goalId: groupTarget.goalId,
          row: found,
          params: opts?.params,
          nodeId: baseTarget.nodeId,
          hint: opts?.hint,
        })
        if ('error' in relay) {
          onNoticeRef.current?.(t('Could not write the workflow startup data into the relay: {0}', relay.error))
          return
        }
        if (relay.store !== getLatest()) set(relay.store)
        const text = workflowDispatchText({
          roleName,
          label: found.name,
          name: relay.name,
          skill: workflowSkillOf(found),
        })
        const rolePeer = peerOf('agent', groupVoice, roleName)
        const from = userPeer()
        const now = Date.now()
        const groupMessage = inboundEnvelope({
          channel: 'group',
          from,
          to: groupPeer(),
          text,
          ts: now,
          cc: [rolePeer],
          goalId: groupTarget.goalId,
        })
        appendGroupMessage(groupMessage)
        // The group-chat inbound envelope lands in the target role's channel: chat.send's "reply to where it came from" and fallback both read the most recent inbound.
        const current = conversationById(getLatest(), groupTarget.conversationId)
        if (current) {
          const inbound = inboundEnvelope({
            channel: 'group',
            from,
            to: rolePeer,
            text,
            ts: now,
            id: groupMessage.id,
            cc: [rolePeer],
            goalId: groupTarget.goalId,
          })
          set({
            ...getLatest(),
            conversations: getLatest().conversations.map((c) =>
              c.id === groupTarget.conversationId
                ? { ...c, channels: [...(c.channels ?? []), inbound].slice(-200), updatedAt: now }
                : c,
            ),
          })
        }
        return runTurn(
          groupTarget,
          text,
          true,
          opts?.hint,
          undefined,
          opts?.images,
          opts?.files,
          found.name,
          false,
          workflowModules(found),
          opts?.params,
          { channel: 'group', from, to: rolePeer, ts: now, envelopeId: groupMessage.id, goalId: groupTarget.goalId ?? undefined },
        )
      }
      const instruction = renderWorkflowInstruction(found.instruction, opts?.params)
      return runTurn(
        baseTarget,
        instruction,
        true,
        opts?.hint,
        undefined,
        opts?.images,
        opts?.files,
        found.name,
        // After a compact turn finishes, do not trigger auto-compaction again (otherwise when writing the summary fails it loops turn after turn, see the isCompactTurn note)
        found.id === 'compact',
        // Prompt module injected with the instruction at trigger time (built-in promptModule / registered prompt;
        // injected once per same context; repeat triggers are deduped by the marker on the live message)
        workflowModules(found),
        // Startup args persist with the instruction: the divider bar draws the args row on expansion and highlights the corresponding text in the instruction
        opts?.params,
      )
    },
    // onNoticeRef is a cross-render stable ref: listing it in deps does not change memoization behavior
    // (goalId stays unlisted — the original implementation does so, see the existing lint warning)
    [nodeId, conversationId, getLatest, runTurn, onNoticeRef],
  )

  /**
   * Manual "compact": triggered by the input box "More → Compact".
   *
   * Unlike auto-compaction (workflow `compact` + api.compact), this runs the snapshot plan the
   * product requires:
   * 1. Only allowed when the agent is idle and there is no running / unfinished-task work;
   * 2. Send a fixed system instruction (CONTEXT_COMPRESSION_COMMAND); this turn **attaches no
   *    tools**;
   * 3. The model outputs plain body; on closing, pack this body into a summary and inactivate all
   *    old messages (see settleTurn).
   */
  const compactNow = useCallback(async (convId?: string) => {
    const id = convId ?? conversationId
    if (!id) return
    if (running[id]) {
      onNoticeRef.current?.(t('The tutor is still answering; wait for this turn to finish before compacting'))
      return
    }
    const latest = getLatest()
    const conv = conversationById(latest, id)
    if (!conv) return
    const busyWork = (conv.works?.sessions ?? []).find(
      (work) => work.status === 'running' || work.task?.status === 'open',
    )
    if (busyWork) {
      onNoticeRef.current?.(t('A task or work is still running; wait until it is idle before compacting'))
      return
    }
    if (activeMessages(conv.messages).length < MIN_ACTIVE_MESSAGES) {
      onNoticeRef.current?.(t('This conversation is still short; compacting now would not save much'))
      return
    }
    const goal = latest.goals.find((item) => item.id === conv.goalId)
    const target = {
      goalId: conv.goalId,
      nodeId: goal?.rootNodeId || null,
      conversationId: id,
      voice: roleOfConversation(conv) as AgentVoice,
    }
    setCompactingConv(id)
    try {
      await runTurn(
        target,
        CONTEXT_COMPRESSION_COMMAND,
        true,
        undefined,
        undefined,
        undefined,
        undefined,
        t('Compact context'),
        true,
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      )
    } finally {
      setCompactingConv(null)
    }
    // onNoticeRef is a cross-render stable ref: listing it in deps does not change memoization behavior
  }, [conversationId, running, getLatest, runTurn, onNoticeRef])

  // The **bodies** of the two refs below are in the hook body, declared before runTurnUnchecked (runTurn's finally
  // reads them); here the latest closure is filled on every render (runWorkflow is in this file, later than runTurn,
  // so the earlier closure cannot reach it — attaching to a ref refreshed per render is exactly for this).
  useEffect(() => {
    autoCompactRef.current = (ratio: number, target?: AgentRunTarget) => {
      onNoticeRef.current?.(t('Context is {0}% used; compacting the earlier conversation...', Math.round(ratio * 100)))
      // target = the just-closed turn: the carrying-voice conversation compacts its own (target.voice follows the goal),
      // no target given = the segment the mentor currently displays (legacy line)
      void runWorkflow('compact', target ? { target } : {})
    }
    wfDrainRef.current = (target: AgentRunTarget) => {
      const q = pendingWfRef.current.get(target.conversationId)
      if (!q || !q.length) {
        // The chain broke (no further handoff this turn): this conversation's trigger counter resets to zero, recount next time
        wfChainRef.current.delete(target.conversationId)
        return false
      }
      const next = q.shift() as { id: string; params?: Record<string, string | number> }
      if (!q.length) pendingWfRef.current.delete(target.conversationId)
      wfChainRef.current.set(target.conversationId, (wfChainRef.current.get(target.conversationId) ?? 0) + 1)
      void runWorkflow(next.id, { params: next.params, target })
      return true
    }
  })

/**
 * Hidden instruction after creating a new plain node / learning goal (the two **built-in
 * workflows** "open lecture" and "study outline").
 *
 * Nodes are now **created first, then handed to the Agent to tidy up**: the title first holds the
 * user's selected original word as placeholder; description and teaching document are both
 * written by the Agent. This is so a click gets immediate feedback — the old flow waited for a
 * "generate description" model request first, and only after the description came back did the
 * Agent start working; the user staring at an empty document waited several extra seconds with
 * nothing visible happening.
 *
 * The instruction text itself lives in learn/workflows (managed uniformly with other built-in
 * workflows; autoTeach is just the legacy entry for "trigger a workflow with an explicit target
 * once").
 */

  /**
   * Auto open lecture after node creation (hidden instruction, not shown to the user); goal nodes
   * go the outline instruction.
   * extra is extra context (e.g. the locating note in the AI outline), entering the model with
   * this turn. attachments are the image and file attachments brought in when the goal or new
   * node was created.
   */
  const autoTeach = useCallback(
    (
      target: AgentRunTarget,
      _goal = false,
      extra?: string,
      attachments?: { images?: PendingImage[]; files?: PendingFile[] },
    ) => {
      runWorkflow('teach-node', {
        target,
        // Auto open lecture after node creation is an **external trigger**: first post a @turtle-dispatcher ticket in the group channel as the user,
        // then enter the dispatcher's context via the hidden workflow instruction; do not borrow an explicit target to run private chat / write mind only.
        viaGroup: true,
        hint: extra,
        ...(target.nodeId ? { claimNodeId: target.nodeId } : {}),
        params: target.nodeId ? { target: target.nodeId } : {},
        images: attachments?.images,
        files: attachments?.files,
      })
    },
    [runWorkflow],
  )

  /**
   * Start a hidden instruction (auto grading after submission, one-click paper generation).
   * nodeId may override: these instructions sometimes aim at the just-switched node,
   * but in that frame store.activeNodeId has not updated yet.
   *
   * Ownership is **by node**, no longer borrowing the current conversation: after the agent panel
   * was tabbed out, "which mentor is in front" and "which mentor this belongs to" are two things —
   * when the submitted node belongs to goal B, even if the tab rests on A's mentor, grading must
   * go into B's conversation. If the goal has no conversation, create one on the spot (addConversation
   * does not switch the active state).
   */
  const runHidden = useCallback(
    (text: string, on?: string, mark?: string) => {
      const s = getLatest()
      const target = on ?? nodeId
      const node = target ? nodeById(s, target) : null
      if (!node) return
      // Use the current conversation directly when the node belongs to its goal; otherwise land in that goal's currently displayed context (create one if none)
      const conv =
        (conversationId && conversationById(s, conversationId)?.goalId === node.goalId
          ? conversationId
          : null) ??
        resolveDisplayedConversation(s, node.goalId) ??
        (() => {
          const made = addConversation(s, node.goalId)
          set(made.store)
          return made.conversation.id
        })()
      void runTurn(
        {
          goalId: node.goalId,
          nodeId: node.id,
          conversationId: conv,
          voice: roleOfConversation(conversationById(getLatest(), conv)) as AgentVoice,
        },
        text,
        true,
        undefined,
        undefined,
        undefined,
        undefined,
        mark,
      )
    },
    [nodeId, conversationId, getLatest, set, runTurn],
  )

  /**
   * Continue the turn "interrupted when the app exited" (the "Continue" button beside the
   * interruption note in the message list).
   * target defaults to the current conversation; keepalive tab panels each pass their own goal.
   *
   * A new loop starts via a **hidden instruction**: the interrupted reply has already closed
   * (recovery happens at load, the inflight marker is cleared); the old turn itself cannot be
   * saved back — what can be done is let the mentor read the interruption note and continue.
   * The instruction is not shown (the interruption note already explains things; another user
   * bubble only takes space), but carries a mark: a "Continue" divider bar lands in the
   * conversation, so this turn is findable in a long chat.
   */
  const resumeInterrupted = useCallback(
    (override?: AgentRunTarget) => {
      // Local variable avoids t: the outer t is the i18n function, which the instruction text must use
      const tgt =
        override ??
        (goalId && conversationId
          ? {
              goalId,
              nodeId: nodeId || null,
              conversationId,
              voice: roleOfConversation(conversationById(getLatest(), conversationId)) as AgentVoice,
            }
          : null)
      if (!tgt) return
      if (running[tgt.conversationId]) {
        onNoticeRef.current?.(t('The tutor is still answering; wait for this turn to finish before resuming'))
        return
      }
      void runTurn(
        tgt,
        t('The previous reply was interrupted when the app exited; the progress above is what was saved. Pick up where it left off and finish what remains — do not redo what is already done.'),
        true,
        undefined,
        undefined,
        undefined,
        undefined,
        t('Resume'),
      )
    },
    // onNoticeRef is a cross-render stable ref: listing it in deps does not change memoization behavior
    [goalId, nodeId, conversationId, running, runTurn, onNoticeRef, getLatest],
  )

  return { send, compactingConv, runWorkflow, compactNow, autoTeach, runHidden, resumeInterrupted }
}
