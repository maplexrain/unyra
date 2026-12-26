/**
 * Work-side host.send facade: validates the delivery protocol, merges the cumulative delivery
 * ledger, and hands the reply back to the role. Isolated from manager lifecycle state so the
 * protocol stays testable and the manager only supplies work lookup / persistence hooks.
 */
import type { HostSandboxApi, HostSendInput } from '../roleWork/types'
import type { WorkSession } from '../types'
import { deliveryDiff, emptyDelivery, hasDelivery, mergeDelivery, renderDeliveryManifest, type DeliveryFile, type DeliveryRecord } from '../delivery'
import { validateDeliverySubmission } from '../deliverySchema'
import { autoSubmitTask } from './task'
import type { WorkDeliveryMeta, WorkNodeWrite } from './types'

export interface WorkHostApiDeps {
  getWork: (workId: string) => WorkSession | undefined
  /** Mark the running handle as having delivered (only for kind: 'delivery'). */
  markDelivered: (workId: string) => void
  patch: (id: string, fn: (w: WorkSession) => WorkSession) => void
  deliverToRole: (work: WorkSession, text: string, meta: WorkDeliveryMeta) => void
  /** Node mutations observed in the current run (used to warn/auto-complete when delivery omitted them). */
  nodeWrites?: () => WorkNodeWrite[]
  /**
   * Real delivery path of a node (used to auto-add omitted node writes to delivery.files):
   * `@docs/<nodeId>` for teaching docs, the settled file path for file nodes.
   */
  nodePath?: (id: string) => string | { path: string; goalId?: string } | undefined
}

export function createWorkHostApi(workId: string, deps: WorkHostApiDeps): HostSandboxApi {
  return {
    send: (input: HostSendInput) => {
      const work = deps.getWork(workId)
      if (!work) return { ok: false, code: 'WORK_NOT_FOUND', error: 'This work has been deleted' }
      const text = input.text.trim()
      if (!text) return { ok: false, code: 'WORK_SEND_EMPTY', error: 'host.send requires text' }

      /*
       * Reply kind decides whether it counts as a "delivery": discuss (discuss / rebut / ask) and
       * handoff (cannot do it, request handoff) both go back into role's context, but must **not** set
       * handle.delivered true, else role thinks the task closed and the user never gets a final answer.
       */
      const kind = input.kind === 'discuss' || input.kind === 'handoff' ? input.kind : 'delivery'
      if (kind === 'handoff' && !input.handoff?.missingCapability?.trim()) {
        return {
          ok: false,
          code: 'WORK_SEND_EMPTY',
          error: 'kind: "handoff" must include handoff.missingCapability: state which capability is missing so role knows what to fill in.',
        }
      }

      /*
       * Merge delivery into the reply (input strictly validated at call site, not in prompt): a failure
       * returns a structured error code right away, so the model fixes one rexecute; on pass it merges with this work's
       * cumulative ledger and appends the manifest, so role knows it can forward via chat.send({ deliveryFrom }).
       */
      const checked = input.delivery === undefined ? null : validateDeliverySubmission(input.delivery)
      if (checked && !checked.ok) return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: checked.error }
      const added = checked?.value
      const before = work.delivery
      const nodeWrites = kind === 'delivery' ? (deps.nodeWrites?.() ?? []) : []
      const autoFiles: DeliveryFile[] = []
      const coveredIds = new Set<string>()
      const nodeRefOf = (id: string): { path: string; goalId?: string } | undefined => {
        const ref = deps.nodePath?.(id)
        if (!ref) return undefined
        return typeof ref === 'string' ? { path: ref } : ref
      }
      if (kind === 'delivery' && nodeWrites.length) {
        const known = [...(before?.files ?? []), ...(added?.files ?? [])]
        for (const f of known) if (f.nodeId) coveredIds.add(f.nodeId)
        for (const w of nodeWrites) {
          if (coveredIds.has(w.id)) continue
          const ref = nodeRefOf(w.id)
          if (ref && known.some((f) => f.path.trim() === ref.path.trim())) coveredIds.add(w.id)
        }
        // Auto-merge node artifacts written this run but omitted from the ledger; sending a warning
        // after the message was already handed to role causes a second host.send and duplicate card.
        for (const w of nodeWrites) {
          if (coveredIds.has(w.id) || w.action === 'deleted') continue
          const ref = nodeRefOf(w.id)
          if (!ref) continue
          autoFiles.push({
            path: ref.path,
            action: w.action,
            ...(ref.goalId ? { goalId: ref.goalId } : {}),
          })
          coveredIds.add(w.id)
        }
      }
      const effectiveAdded: DeliveryRecord | undefined =
        added && autoFiles.length
          ? { files: [...added.files, ...autoFiles], sources: [...added.sources] }
          : (added ?? (autoFiles.length ? { files: autoFiles, sources: [] } : undefined))
      let merged = before
      if (effectiveAdded) {
        merged = mergeDelivery(
          merged ? { files: [...merged.files], sources: [...merged.sources] } : emptyDelivery(),
          effectiveAdded,
        )
      }
      // A single message carries only this diff; work.delivery keeps the cumulative ledger, so old items do not resurrect when role forwards.
      const diff = effectiveAdded && merged ? deliveryDiff(before, merged) : undefined
      let deduped: DeliveryRecord | undefined
      if (effectiveAdded && merged && !(diff && hasDelivery(diff))) {
        // Re-sending already-registered paths yields no new diff; re-surface the requested existing
        // entries so the message still carries a forwardable ledger (never attached:false/fromMissing).
        const files = merged.files.filter((f) =>
          effectiveAdded.files.some((a) => a.path === f.path || (!!a.nodeId && a.nodeId === f.nodeId)),
        )
        const sources = merged.sources.filter((s) => effectiveAdded.sources.some((a) => a.url === s.url))
        if (files.length || sources.length) deduped = { files, sources }
      }
      const shown = diff && hasDelivery(diff) ? diff : deduped
      const body = shown ? text + '\n\n' + renderDeliveryManifest(shown) : text

      const now = Date.now()
      let taskAutoSubmitted = false
      let taskKeptOpen = false
      let remainingTodoIndexes: number[] = []
      if (kind === 'delivery') {
        deps.markDelivered(workId)
        deps.patch(workId, (w) => {
          /*
           * A delivery only closes the task when every todo is already flagged. If todos remain
           * unchecked, this delivery is an intermediate artifact (e.g. process-feedback report),
           * not a final submission: keep the task open so the follow-up wake continues the remaining
           * work instead of force-closing them with [auto-closed on delivery].
           */
          let closed: ReturnType<typeof autoSubmitTask> = null
          if (w.task && w.task.status === 'open') {
            const pending = w.task.todos.filter((todo) => !todo.flag)
            if (pending.length) {
              taskKeptOpen = true
              remainingTodoIndexes = pending.map((todo) => todo.index)
            } else {
              closed = autoSubmitTask(w.task, now)
              if (closed) taskAutoSubmitted = true
            }
          }
          return {
            ...w,
            lastDelivery: text,
            lastActiveAt: now,
            awaitingRoleReply: false,
            ...(closed ? { task: closed } : {}),
            ...(merged ? { delivery: merged } : {}),
          }
        })
      } else {
        // discuss / handoff are progress on this line only: they do not overwrite the previous delivery body nor change delivered;
        // awaitingRoleReply pauses forced wakes until the role's next message arrives.
        deps.patch(workId, (w) => ({
          ...w,
          lastActiveAt: now,
          awaitingRoleReply: kind === 'discuss' || kind === 'handoff',
          ...(merged ? { delivery: merged } : {}),
        }))
      }
      deps.deliverToRole(work, body, {
        ...(input.messageId ? { quoteMessageId: input.messageId } : {}),
        ...(input.extra ? { extra: input.extra } : {}),
        ...(shown ? { delivery: shown } : {}),
        ...(kind !== 'delivery' ? { kind } : {}),
        ...(input.internalNotes?.trim() ? { internalNotes: input.internalNotes.trim() } : {}),
        ...(work.origin ? { originContext: work.origin } : {}),
      })
      const warnings: string[] = []
      if (taskKeptOpen && remainingTodoIndexes.length) {
        warnings.push(
          'Task remains open: todo(s) ' +
            remainingTodoIndexes.map((i) => '#' + i).join(', ') +
            ' are still unchecked, so this delivery was treated as progress, not the final submission. Continue the remaining todos and finish with api.task.submit() before the final delivery.',
        )
      }
      const coveredNow = new Set<string>()
      for (const f of merged?.files ?? []) {
        if (f.nodeId) coveredNow.add(f.nodeId)
      }
      for (const w of nodeWrites) {
        if (coveredNow.has(w.id)) continue
        const ref = nodeRefOf(w.id)
        if (ref && (merged?.files ?? []).some((f) => f.path.trim() === ref.path.trim())) coveredNow.add(w.id)
      }
      const missingNodeWrites = nodeWrites.filter((w) => !coveredNow.has(w.id))
      if (kind === 'delivery' && missingNodeWrites.length) {
        warnings.push(
          'Delivery ledger omitted node artifacts created/updated in this run (' +
            missingNodeWrites
              .slice(-5)
              .map((w) => w.action + ' ' + w.id + (w.title ? ' "' + w.title + '"' : ''))
              .join('; ') +
            '). The learner will see no deliverable card for them: call host.send again with delivery: { files: [{ path, title?, action, note? }], sources: [...] } — path is a real path (@docs/<nodeId> for teaching docs, the settled file path for file nodes, or an absolute file path); title is optional and display-only; action = created|updated|deleted. No nodeId field.',
        )
      } else if (kind === 'delivery' && !merged) {
        warnings.push(
          'No delivery ledger this time: role only receives the body and the file list is empty. If you wrote files or nodes this round, add them in delivery.files and send the delivery message again.',
        )
      }
      return {
        ok: true,
        at: now,
        ...(taskAutoSubmitted ? { taskAutoSubmitted: true } : {}),
        ...(taskKeptOpen
          ? { taskKeptOpen: true, remainingTodos: remainingTodoIndexes }
          : {}),
        delivered: kind === 'delivery',
        ...(kind !== 'delivery' ? { queued: true } : {}),
        deliveryAccepted: {
          attached: !!shown,
          files: shown?.files.length ?? 0,
          sources: shown?.sources.length ?? 0,
          cumulativeFiles: merged?.files.length ?? 0,
          cumulativeSources: merged?.sources.length ?? 0,
          ...(autoFiles.length
            ? {
                autoAddedFiles: autoFiles.map((f) => ({
                  path: f.path,
                  action: f.action,
                  ...(f.goalId ? { goalId: f.goalId } : {}),
                })),
              }
            : {}),
          ...(deduped ? { deduped: true } : {}),
          ...(missingNodeWrites.length
            ? {
                missingNodeWrites: missingNodeWrites.slice(-5).map((w) => ({
                  id: w.id,
                  action: w.action,
                  ...(w.title ? { title: w.title } : {}),
                })),
              }
            : {}),
        },
        thisCall: { files: shown?.files.length ?? 0, sources: shown?.sources.length ?? 0 },
        cumulative: { files: merged?.files.length ?? 0, sources: merged?.sources.length ?? 0 },
        files: merged?.files.length ?? 0,
        sources: merged?.sources.length ?? 0,
        ...(warnings.length ? { warnings } : {}),
        ...(kind !== 'delivery' ? { kind } : {}),
      }
    },
  }
}