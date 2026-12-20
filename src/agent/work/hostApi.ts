/**
 * Work-side host.send facade: validates the delivery protocol, merges the cumulative delivery
 * ledger, and hands the reply back to the role. Isolated from manager lifecycle state so the
 * protocol stays testable and the manager only supplies work lookup / persistence hooks.
 */
import type { HostSandboxApi, HostSendInput } from '../roleWork/types'
import type { WorkSession } from '../types'
import { deliveryDiff, emptyDelivery, hasDelivery, mergeDelivery, renderDeliveryManifest } from '../delivery'
import { validateDeliverySubmission } from '../deliverySchema'
import { autoSubmitTask } from './task'
import type { WorkDeliveryMeta, WorkNodeWrite } from './types'

export interface WorkHostApiDeps {
  getWork: (workId: string) => WorkSession | undefined
  /** Mark the running handle as having delivered (only for kind: 'delivery'). */
  markDelivered: (workId: string) => void
  patch: (id: string, fn: (w: WorkSession) => WorkSession) => void
  deliverToRole: (work: WorkSession, text: string, meta: WorkDeliveryMeta) => void
  /** Node mutations observed in the current run (used to warn when delivery omitted them). */
  nodeWrites?: () => WorkNodeWrite[]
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
      let merged = before
      if (added) {
        merged = mergeDelivery(
          merged ? { files: [...merged.files], sources: [...merged.sources] } : emptyDelivery(),
          added,
        )
      }
      // A single message carries only this diff; work.delivery keeps the cumulative ledger, so old items do not resurrect when role forwards.
      const diff = added && merged ? deliveryDiff(before, merged) : undefined
      const shown = diff && hasDelivery(diff) ? diff : undefined
      const body = shown ? text + '\n\n' + renderDeliveryManifest(shown) : text

      const now = Date.now()
      let taskAutoSubmitted = false
      let autoClosedIndexes: number[] = []
      if (kind === 'delivery') {
        deps.markDelivered(workId)
        deps.patch(workId, (w) => {
          /*
           * A final delivery ends the current task: leaving it open would block the role's next
           * workflow dispatch with WORK_HAS_UNSUBMITTED_TASK even though the deliverable is done.
           */
          if (w.task && w.task.status === 'open') {
            autoClosedIndexes = w.task.todos.filter((todo) => !todo.flag).map((todo) => todo.index)
          }
          const closed = autoSubmitTask(w.task, now)
          if (closed) taskAutoSubmitted = true
          return {
            ...w,
            lastDelivery: text,
            lastActiveAt: now,
            ...(closed ? { task: closed } : {}),
            ...(merged ? { delivery: merged } : {}),
          }
        })
      } else {
        // discuss / handoff are progress on this line only: they do not overwrite the previous delivery body nor change delivered
        deps.patch(workId, (w) => ({ ...w, lastActiveAt: now, ...(merged ? { delivery: merged } : {}) }))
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
      if (taskAutoSubmitted && autoClosedIndexes.length) {
        warnings.push(
          'Task was auto-submitted on delivery; remaining todo(s) ' +
            autoClosedIndexes.map((i) => '#' + i).join(', ') +
            ' were marked done with [auto-closed on delivery] and can no longer be updated.',
        )
      }
      const nodeWrites = kind === 'delivery' ? (deps.nodeWrites?.() ?? []) : []
      const covered = new Set((merged?.files ?? []).map((f) => f.nodeId || f.path))
      const missingNodeWrites = nodeWrites.filter((w) => !covered.has(w.id))
      if (kind === 'delivery' && missingNodeWrites.length) {
        warnings.push(
          'Delivery ledger omitted node artifacts created/updated in this run (' +
            missingNodeWrites
              .slice(-5)
              .map((w) => w.action + ' ' + w.id + (w.title ? ' "' + w.title + '"' : ''))
              .join('; ') +
            '). The learner will see no deliverable card for them: call host.send again with delivery: { files: [{ path, action, nodeId }], sources: [...] } (path = data-tree title path, nodeId = node uuid, action = created|updated|deleted).',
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
        delivered: kind === 'delivery',
        deliveryAccepted: {
          attached: !!shown,
          files: shown?.files.length ?? 0,
          sources: shown?.sources.length ?? 0,
          cumulativeFiles: merged?.files.length ?? 0,
          cumulativeSources: merged?.sources.length ?? 0,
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