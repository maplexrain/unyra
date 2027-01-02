/**
 * What this file owns: api assembly for the learning-orchestration domain (exam / memory /
 * schedule / method / task / compact / delivery) — exam authoring and answering,
 * long-term and working memory, schedule reminders, method library, task list, code-block
 * output, workspace directory, context compaction, and delivery ledger.
 * The capabilities themselves live on the host's learn/* and agent/delivery; this file only
 * shapes arguments and registers.
 */
import { runMethodEntry } from '../../../learn/methods'
import { asExamPayload, asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions } from '../types'

/** Learning-orchestration domain: exam / memory / schedule / method / task / compact / delivery */
export function installLearnModule(ctx: ApiModuleContext): void {
  const exam = ctx.service<NonNullable<SandboxOptions['exam']>>('exam')
  const memory = ctx.service<NonNullable<SandboxOptions['memory']>>('memory')
  const schedule = ctx.service<NonNullable<SandboxOptions['schedule']>>('schedule')
  const methods = ctx.service<NonNullable<SandboxOptions['methods']>>('methods')
  const task = ctx.service<NonNullable<SandboxOptions['task']>>('task')
  const compactOps = ctx.service<NonNullable<SandboxOptions['compact']>>('compact')
  const delivery = ctx.service<NonNullable<SandboxOptions['delivery']>>('delivery')
  const { api, log } = ctx
  // When an explicit capability context is present, goal-only learning APIs are mounted only
  // for goal-bound conversations. Legacy sessions without context keep the full surface.
  const hasGoal = !ctx.runtime.context || Boolean(ctx.runtime.context.goalId)
  if (exam && hasGoal) {
    // Authoring goes through exam.create: persist .exam.xml under the goal files and reuse the canvas shell;
    // other exam.* own the answering side: read paper, grade, explain, delete paper.
    wrapApi(api, 'exam.create', (args) => exam.create(asExamPayload(args[0])), log)
    wrapApi(api, 'exam.read', (args) => {
      const raw = args[0]
      if (typeof raw === 'string') return exam.read(raw.trim() || undefined)
      const q = asRecord(raw)
      return exam.read(
        Object.keys(q).length
          ? {
              ...(typeof q.attemptId === 'string' && q.attemptId.trim() ? { attemptId: q.attemptId.trim() } : {}),
              ...(typeof q.offset === 'number' ? { offset: q.offset } : {}),
              ...(typeof q.limit === 'number' ? { limit: q.limit } : {}),
            }
          : undefined,
      )
    }, log)
    wrapApi(api, 'exam.grade', (args) => exam.grade(asRecord(args[0])), log)
    wrapApi(api, 'exam.bank', (args) => exam.bank(args[0] && typeof args[0] === 'object' ? asRecord(args[0]) : undefined), log)
    wrapApi(api, 'exam.rotateSheet', (args) => exam.rotateSheet(asRecord(args[0])), log)
    wrapApi(api, 'exam.previewCrop', (args) => exam.previewCrop(asRecord(args[0])), log)
    wrapApi(api, 'exam.cropAnswer', (args) => exam.cropAnswer(asRecord(args[0])), log)
    wrapApi(api, 'exam.explain', (args) => exam.explain(asRecord(args[0])), log)
    wrapApi(api, 'exam.delete', (args) => exam.remove(asRecord(args[0])), log)
  }

  if (memory) {
    wrapApi(api, 'memory.list', (args) => memory.list(args.length && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : undefined), log)
    wrapApi(api, 'memory.get', (args) => memory.get(asText(args[0]).trim()), log)
    wrapApi(api, 'memory.create', (args) => memory.create(asRecord(args[0])), log)
    // Update is (uuid, patch): two positional arguments, not merged into one object — uuid is identity, patch is content
    wrapApi(api, 'memory.update', (args) => memory.update(asText(args[0]).trim(), asRecord(args[1])), log)
    // Delete takes optional { confirm }: long-term memory requires it, working memory does not (see learn/memory)
    wrapApi(api, 'memory.delete', (args) => memory.remove(asText(args[0]).trim(), args[1] && typeof args[1] === 'object' ? (args[1] as Record<string, unknown>) : undefined), log)
    /**
     * One-page note (read it first on opening): the recent few summaries in this goal's memory
     * compose one page, saving the two steps of list + per-entry get. Cross-round-unchanging
     * things such as the profile and route should be handed out as one page before starting.
     */
    wrapApi(api, 'memory.context', async (args) => {
      const q = args[0] && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : {}
      const scope = q.scope === 'long' ? 'long' : 'work'
      const maxChars = typeof q.maxChars === 'number' ? Math.max(200, Math.min(q.maxChars, 4000)) : 600
      const listed = await Promise.resolve(memory.list({ type: scope }))
      const rawItems = (listed as { items?: unknown })?.items
      const items: unknown[] = Array.isArray(rawItems) ? rawItems : Array.isArray(listed) ? (listed as unknown[]) : []
      const picked = items.slice(0, 3)
      const parts: string[] = []
      for (const it of picked) {
        const uuid = typeof (it as { uuid?: unknown })?.uuid === 'string' ? (it as { uuid: string }).uuid : typeof it === 'string' ? it : ''
        if (!uuid) continue
        const full = (await Promise.resolve(memory.get(uuid))) as { title?: unknown; content?: unknown; error?: unknown } | null
        if (!full || typeof full.error !== 'undefined') continue
        const title = typeof full.title === 'string' ? full.title : ''
        const content = typeof full.content === 'string' ? full.content.trim() : ''
        if (content) parts.push('## ' + title + '\n' + content)
      }
      let text = parts.join('\n\n')
      if (text.length > maxChars) text = text.slice(0, maxChars) + '\n…(truncated; use memory.get(uuid) for full text)'
      return { ok: true, scope, count: parts.length, text }
    }, log)
  }

  // Schedule: book reminders for the user (see learn/schedule). Ringing and "confirm" live on the host; the agent only writes this table
  if (schedule) {
    wrapApi(api, 'schedule.list', (args) => schedule.list(args.length && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : undefined), log)
    wrapApi(api, 'schedule.create', (args) => schedule.create(asRecord(args[0])), log)
    // Update is (id, patch): same positional-argument style as memory.update
    wrapApi(api, 'schedule.update', (args) => schedule.update(asText(args[0]).trim(), asRecord(args[1])), log)
    wrapApi(api, 'schedule.complete', (args) => schedule.complete(asText(args[0]).trim()), log)
    wrapApi(api, 'schedule.remove', (args) => schedule.remove(asText(args[0]).trim()), log)
  }

  if (methods && hasGoal) {
    const m = methods
    wrapApi(api, 'method.list', () => m.list(), log)
    wrapApi(api, 'method.create', (args) => m.create(asRecord(args[0])), log)
    wrapApi(api, 'method.delete', (args) => m.remove(asText(args[0]).trim()), log)
    wrapApi(api, 'method.call', async (args) => {
      const name = asText(args[0]).trim()
      const entry = m.find(name)
      if (!entry) {
        const names = m.list() as { items?: Array<{ name: string }> }
        const have = names.items?.map((x) => x.name).join(', ') ?? ''
        return {
          error:
            'No function named "' + name + '". ' +
            (have ? 'Existing: ' + have + '.' : 'This goal has no functions yet (create one with method.create first).'),
        }
      }
      /**
       * Execution and super-document share one channel: runMethodEntry awaits async functions and
       * folds non-structurally-cloneable values like "returned an api / function" into plain words
       * — otherwise the Worker reply blows up the whole batch execute on postMessage, while the
       * function has already been stored.
       */
      try {
        return await runMethodEntry(entry, api, args.slice(1))
      } catch (err) {
        return { error: '"' + entry.name + '" failed: ' + (err instanceof Error ? err.message : String(err)) }
      }
    }, log)
  }

  if (task && hasGoal) {
    wrapApi(api, 'task.create', (args) => task.create(args[0] && typeof args[0] === 'object' ? (args[0] as never) : undefined), log)
    wrapApi(api, 'task.list', () => task.list(), log)
    wrapApi(api, 'task.add', (args) => task.add(args[0] as never), log)
    wrapApi(api, 'task.delete', (args) => task.delete(Number(args[0])), log)
    wrapApi(api, 'task.update', (args) => task.update(args[0] as never), log)
    wrapApi(api, 'task.submit', (args) => task.submit(args[0] && typeof args[0] === 'object' ? (args[0] as never) : undefined), log)
  }

  // Context compaction: the summary is written by the agent itself (see learn/compact)
  if (compactOps) {
    wrapApi(api, 'compact', (args) => compactOps.write(asRecord(args[0])), log)
  }
  // This round's delivery ledger (file changes / references): the host collects it onto this round's message, see agent/delivery
  if (delivery) {
    wrapApi(api, 'delivery.submit', (args) => delivery.submit(asRecord(args[0])), log)
  }
}

/** Compatibility wrapper for existing callers/tests. */
export function installLearn(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  installLearnModule(legacyApiModuleContext(api, opts, log))
}
