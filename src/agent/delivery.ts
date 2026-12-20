/**
 * What this file owns: a record of "what this round of conversation delivered" — which
 * files changed, which sources were cited.
 *
 * Why a separate structured record instead of letting the model restate it in the body: the
 * body's "## References" and chips are **narration**, written differently each time (some
 * omit, some vary in format), and the UI cannot build a uniform display from it. Registering
 * the delivery as data separately lets the UI render one entry per line fixed at the bottom
 * of the message and persist it with the session.
 *
 * Only the "result", not the "process", is recorded: file changes are the product of this
 * round's output/edit, and references are sources actually read and cited this round.
 * Tool-call logs do not enter (that is the process, see the tool section).
 */

/** File change type: added / modified / deleted */
export type DeliveryAction = 'created' | 'updated' | 'deleted'

export interface DeliveryFile {
  /**
   * Real path of the artifact: absolute path, `@files/…` / `@goal/…` file path, or
   * `@docs/<nodeId>` for a teaching document. The content browser decides the viewer from it.
   */
  path: string
  /** Display title for the UI row (optional; never used to identify or resolve the target) */
  title?: string
  action: DeliveryAction
  /** One-line note of what changed (optional) */
  note?: string
  goalId?: string
  /** Legacy stored records only; new submissions identify targets by path alone. */
  nodeId?: string
}

export interface DeliverySource {
  title: string
  url: string
}

export interface DeliveryRecord {
  files: DeliveryFile[]
  sources: DeliverySource[]
}

/** Max entries recorded per message: one line per entry in the component; overflow goes to ellipsis and title, not filling the screen */
export const MAX_DELIVERY_FILES = 12
export const MAX_DELIVERY_SOURCES = 12

export function emptyDelivery(): DeliveryRecord {
  return { files: [], sources: [] }
}

/** Whether there is anything to display (an empty record renders no component) */
export function hasDelivery(d?: DeliveryRecord | null): boolean {
  return !!d && (d.files.length > 0 || d.sources.length > 0)
}

const ACTIONS: readonly DeliveryAction[] = ['created', 'updated', 'deleted']
const isAction = (v: unknown): v is DeliveryAction => typeof v === 'string' && (ACTIONS as readonly string[]).includes(v)

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

/** Only http(s) accepted: sources in the component are clickable; other protocols have no meaning when opened */
function httpUrl(v: unknown): string {
  const s = str(v)
  return /^https?:\/\//i.test(s) ? s : ''
}

/**
 * Normalization on read: shape fixed, length truncated, deduped by path / URL.
 *
 * Same discipline as other normalize: legacy data with no such field, or corrupted by hand,
 * falls back to undefined or an empty record here; the UI must never receive a weird shape
 * (the component iterates as an array and one missing entry blows up the whole block).
 */
export function normalizeDelivery(raw: unknown): DeliveryRecord | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as { files?: unknown; sources?: unknown }

  const files: DeliveryFile[] = []
  const seenPath = new Set<string>()
  if (Array.isArray(r.files)) {
    for (const item of r.files) {
      if (!item || typeof item !== 'object') continue
      const f = item as {
        path?: unknown
        deliveryPath?: unknown
        docPath?: unknown
        title?: unknown
        action?: unknown
        note?: unknown
        goalId?: unknown
        nodeId?: unknown
      }
      const rawPath = str(f.path) || str(f.deliveryPath) || str(f.docPath) || str(f.title) || str(f.nodeId)
      if (!rawPath || seenPath.has(rawPath)) continue
      seenPath.add(rawPath)
      const title = str(f.title)
      const note = str(f.note)
      const goalId = str(f.goalId)
      const nodeId = str(f.nodeId)
      files.push({
        path: rawPath,
        ...(title && title !== rawPath ? { title } : {}),
        action: isAction(f.action) ? f.action : 'updated',
        ...(note ? { note } : {}),
        ...(goalId ? { goalId } : {}),
        ...(nodeId ? { nodeId } : {}),
      })
      if (files.length >= MAX_DELIVERY_FILES) break
    }
  }

  const sources: DeliverySource[] = []
  const seenUrl = new Set<string>()
  if (Array.isArray(r.sources)) {
    for (const item of r.sources) {
      if (!item || typeof item !== 'object') continue
      const s = item as { title?: unknown; url?: unknown }
      const url = httpUrl(s.url)
      if (!url || seenUrl.has(url)) continue
      seenUrl.add(url)
      sources.push({ title: str(s.title) || url, url })
      if (sources.length >= MAX_DELIVERY_SOURCES) break
    }
  }

  if (!files.length && !sources.length) return undefined
  return { files, sources }
}

/**
 * Merge one submit into this round's total ledger: registered in several batches within the
 * same round (write files first, add sources later) still produces one component. The same
 * path / same URL keeps only the first entry; a later note does not override the earlier
 * judgment.
 */
export function mergeDelivery(into: DeliveryRecord, next: DeliveryRecord): DeliveryRecord {
  const existingByPath = new Map(into.files.map((f) => [f.path, f]))
  for (const f of next.files) {
    const existing = existingByPath.get(f.path)
    if (existing) {
      const patched = {
        ...existing,
        ...(existing.nodeId || !f.nodeId ? {} : { nodeId: f.nodeId }),
        ...(existing.goalId || !f.goalId ? {} : { goalId: f.goalId }),
        ...(existing.title || !f.title ? {} : { title: f.title }),
      }
      if (
        patched.nodeId !== existing.nodeId ||
        patched.goalId !== existing.goalId ||
        patched.title !== existing.title
      ) {
        // Do not mutate the old entry in place: the caller may still hold a before snapshot to compute a diff
        into.files[into.files.indexOf(existing)] = patched
        existingByPath.set(f.path, patched)
      }
      continue
    }
    existingByPath.set(f.path, f)
    if (into.files.length < MAX_DELIVERY_FILES) into.files.push(f)
  }
  const urls = new Set(into.sources.map((s) => s.url))
  for (const s of next.sources) {
    if (urls.has(s.url)) continue
    urls.add(s.url)
    if (into.sources.length < MAX_DELIVERY_SOURCES) into.sources.push(s)
  }
  return into
}

/**
 * Take only the delivery items "actually added or changed this time", for attaching to one
 * message.
 *
 * The work session keeps the cumulative ledger, but every message back to the role must not
 * carry the full history: otherwise on the second delivery, files already registered the
 * previous round appear again in the bubble, and the role forwards them again, so the user
 * sees the same file reported as "added" twice. Cumulative ledger and message ledger are
 * separate; the UI consumes only the diff.
 */
export function deliveryDiff(before: DeliveryRecord | undefined, after: DeliveryRecord): DeliveryRecord {
  const prevFiles = new Map((before?.files ?? []).map((f) => [f.path, f]))
  const files = after.files.filter((f) => {
    const old = prevFiles.get(f.path)
    return (
      !old ||
      old.action !== f.action ||
      old.note !== f.note ||
      old.goalId !== f.goalId ||
      old.nodeId !== f.nodeId
    )
  })
  const prevSources = new Set((before?.sources ?? []).map((s) => s.url))
  const sources = after.sources.filter((s) => !prevSources.has(s.url))
  return { files, sources }
}

/** Starting marker of the delivery list in the body; the role-side UI cuts the list by it, keeping only the bubble and delivery block */
export const DELIVERY_MANIFEST_HEAD = '[Delivery manifest]'

const ACTION_LABEL: Record<DeliveryAction, string> = {
  created: 'created',
  updated: 'updated',
  deleted: 'deleted',
}

/**
 * List appended to the body end when work reports back via host.send: it both tells the
 * role "this message carries deliverables" and spells out the deliveryFrom usage. The
 * structured ledger is also attached to the envelope; the list is only an index for the
 * model.
 */
export function renderDeliveryManifest(delivery: DeliveryRecord): string {
  const lines = [
    DELIVERY_MANIFEST_HEAD + `This reply carries structured deliverables: ${delivery.files.length} file(s), ${delivery.sources.length} source(s).`,
  ]
  for (const f of delivery.files) {
    lines.push(`- File: ${f.path} (${ACTION_LABEL[f.action]})${f.note ? ' — ' + f.note : ''}`)
  }
  for (const s of delivery.sources) {
    lines.push(`- Source: ${s.title} — ${s.url}`)
  }
  lines.push(
    'When forwarding to the user, call api.chat.send({ deliveryFrom: "this message id" }) to attach this delivery record instead of retyping files and sources; the message id is in the inbound metadata.',
  )
  return lines.join('\n')
}

/** Cut the delivery list from the body: the UI already has the DeliveryBlock, so the same ledger is not shown again as plain text */
export function stripDeliveryManifest(text: string): string {
  const at = text.lastIndexOf('\n\n' + DELIVERY_MANIFEST_HEAD)
  if (at < 0) return text
  return text.slice(0, at).trimEnd()
}
