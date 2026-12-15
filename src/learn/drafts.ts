import { tabIdNodeId } from './tabs'
import { sameEditorText } from '../lib/editorText'

/**
 * Draft area: body text changed but not saved yet.
 *
 * Why the source view does not write straight into the document: that is
 * **save-on-change** (store flushes to disk with 500ms debounce), so 'halfway changed'
 * and 'finished' are indistinguishable in the data — abandoning the half change means
 * deleting it back line by line, and the Agent could read it before you finished.
 * After switching to 'draft first, save manually (Ctrl+S)', 'unsaved' becomes a clear
 * state (the dot on the tab), and saving is one explicit action.
 *
 * The key is the tab id (see tabs' tabKey): one document one tab; the two share the
 * same identity. The value is the **whole body**, no diff: the body is a few KB of
 * Markdown, storing it whole is the plainest approach and avoids corruption only the
 * user could see, such as a wrongly computed patch.
 *
 * It persists alongside state.json (same file as tabs and current goal, see
 * learn/files's buildState): close and reopen the app, unsaved changes are still there,
 * and the dot on the tab is still there — that is what distinguishes 'a draft' from 'a
 * variable in memory'.
 */
export type Drafts = Record<string, string>

/** A tab's drafted body; none means 'not changed' (legacy keys from the dual-tab era carry a view suffix, still recognized on read-back) */
export function draftOf(drafts: Drafts | undefined, id: string | null): string | undefined {
  if (!drafts || !id) return undefined
  if (Object.prototype.hasOwnProperty.call(drafts, id)) return drafts[id]
  // In the dual-tab era drafts were stored on tab ids with a view suffix; after tabs merged, the suffix-less id still finds the old draft
  for (const legacy of [id + ':source', id + ':preview']) {
    if (Object.prototype.hasOwnProperty.call(drafts, legacy)) return drafts[legacy]
  }
  return undefined
}

/** Record a draft (used when the caller itself judges whether anything changed) */
export function putDraft(drafts: Drafts, id: string, text: string): Drafts {
  if (drafts[id] === text) return drafts
  return { ...drafts, [id]: text }
}

/** Drop a draft: after a successful save, or when the user restored it to the original (legacy dual-tab-era keys cleared too) */
export function dropDraft(drafts: Drafts, id: string): Drafts {
  const legacy = [id + ':source', id + ':preview']
  if (
    !Object.prototype.hasOwnProperty.call(drafts, id) &&
    !legacy.some((k) => Object.prototype.hasOwnProperty.call(drafts, k))
  ) {
    return drafts
  }
  const next = { ...drafts }
  delete next[id]
  for (const k of legacy) delete next[k]
  return next
}

/**
 * Record a change; delete this entry when it is identical to the **saved copy**.
 *
 * 'Are there unsaved changes' should have one criterion only: whether this entry exists
 * in the draft area. So after the user restores the body to the original, the dot on
 * the tab clears by itself — no one has to compare two copies of the body again.
 */
export function stageDraft(drafts: Drafts, id: string, text: string, saved: string): Drafts {
  // The editor hands back LF; the baseline on disk / in the store may be CRLF. A line-ending-only difference is not a change.
  return sameEditorText(text, saved) ? dropDraft(drafts, id) : putDraft(drafts, id, text)
}

/** A set of tabs is gone (delete note, delete node): clear its drafts too, so the key is not held and hit again later */
export function dropDrafts(drafts: Drafts, ids: string[]): Drafts {
  if (!ids.length) return drafts
  let hit = false
  const next = { ...drafts }
  for (const rawId of ids) {
    const toCheck = [rawId, rawId + ':source', rawId + ':preview']
    for (const id of toCheck) {
      if (Object.prototype.hasOwnProperty.call(next, id)) {
        delete next[id]
        hit = true
      }
    }
  }
  return hit ? next : drafts
}

/**
 * Rename: the draft moves with the tab.
 *
 * The tab id carries the note name (`n:{node}:{name}`); once the name changes, the key
 * no longer matches — without moving it, the body the user was halfway editing
 * **stays on a key no one can read**: the dot on the tab is gone and the content cannot
 * come back.
 */
export function moveDraft(drafts: Drafts, fromId: string, toId: string): Drafts {
  if (fromId === toId) return drafts
  if (!Object.prototype.hasOwnProperty.call(drafts, fromId)) return drafts
  const next = { ...drafts }
  const text = next[fromId]
  delete next[fromId]
  next[toId] = text
  return next
}

/**
 * The draft area read back: the key must be a string and the value must be a string;
 * anything else is dropped.
 *
 * Ones pointing at nodes that no longer exist are dropped too (the node is gone, keeping
 * its body is pointless); local files **do not check existence on disk** — checking
 * existence means touching disk one by one, and this step is on the startup critical
 * path; files in the list getting deleted later is normal, and reporting 'file not
 * found' on opening is far cheaper (same as localFiles).
 */
export function normalizeDrafts(raw: unknown, nodeIds: Set<string>): Drafts {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Drafts = {}
  for (const [id, text] of Object.entries(raw as Record<string, unknown>)) {
    if (!id || typeof text !== 'string') continue
    const nodeId = tabIdNodeId(id)
    if (nodeId && !nodeIds.has(nodeId)) continue
    out[id] = text
  }
  return out
}
