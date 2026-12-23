/**
 * Compact carry-over digest when a work hits the context limit and is recycled into a fresh
 * work id. The replacement work has none of the old conversation, so without this the model
 * reconstructs past rounds from file mtimes and misstates timing (feedback report 3, P1-1).
 *
 * Pure function over the persisted work session; bounded so it can ride inside <prior_context>.
 */
import type { WorkSession } from '../types'

const MAX_DIGEST_CHARS = 2200

function iso(ts: number | undefined): string {
  return typeof ts === 'number' && Number.isFinite(ts) ? new Date(ts).toISOString() : ''
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean
}

export function workRecycleDigest(work: WorkSession): string {
  const lines: string[] = []
  lines.push(
    `[Recycled work history] Previous work "${work.name}" (id ${work.id}) reached the 100k context limit and was replaced. Facts from its ledger:`,
  )
  const taskLine = work.task
    ? `task: ${work.task.status} "${clip(work.task.title, 60)}" (${work.task.todos.filter((t) => t.flag).length}/${work.task.todos.length} todos done)`
    : 'task: none'
  lines.push(
    `- runs=${work.runs} runtimeMs=${work.runtimeMs} created=${iso(work.createdAt)} lastActive=${iso(work.lastActiveAt)}; ${taskLine}`,
  )

  const delivery = work.delivery
  if (delivery) {
    const files = (delivery.files ?? [])
      .slice(0, 12)
      .map((f) => `${f.action ?? 'updated'}:${f.path}${f.title ? ` (${clip(f.title, 36)})` : ''}`)
    if (files.length) lines.push('- last delivery files: ' + files.join('; '))
    const sources = (delivery.sources ?? []).slice(0, 8).map((s) => `${clip(s.title, 40)} <${s.url}>`)
    if (sources.length) lines.push('- last delivery sources: ' + sources.join('; '))
  } else if (typeof work.lastDelivery === 'string' && work.lastDelivery.trim()) {
    lines.push('- last delivery text: ' + clip(work.lastDelivery, 320))
  }

  const todos = work.task?.todos ?? []
  const completed = todos.filter((t) => t.flag && t.comment).slice(-6)
  if (completed.length) {
    lines.push(
      '- recent todo notes: ' +
        completed.map((t) => `${clip(t.title, 36)}: ${clip(t.comment ?? '', 80)}`).join('; '),
    )
  }

  const trace = work.execTrace.slice(-12)
  if (trace.length) {
    lines.push(
      '- recent executes (UTC start→end ms ok title): ' +
        trace
          .map(
            (t) =>
              `${iso(t.at)}→${t.endedAt ? iso(t.endedAt) : '?'} ${t.durationMs ?? '?'}ms ${
                t.ok === false ? 'FAIL' : 'ok'
              } ${clip(t.title ?? '', 46)}`,
          )
          .join('; '),
    )
  }

  const body = lines.join('\n')
  return body.length > MAX_DIGEST_CHARS ? body.slice(0, MAX_DIGEST_CHARS) + '\n… (recycled digest truncated)' : body
}