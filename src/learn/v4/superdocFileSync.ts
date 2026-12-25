/**
 * Sync superdoc file node (`.html`) -> node summary.
 *
 * The superdoc body lives in the HTML itself; there is no separate parser. This does
 * only three things: confirm the `unyra-viewer=superdoc` marker, write the body
 * length back to `viewerMeta.chars` (empty-shell detection relies on it), and, when
 * the title is still 'New Superdoc', fill in a concrete name from the HTML `<title>`.
 */

import type { LearnStore } from '../types'
import type { NodeRecord } from './types'
import { resolveFileUrlRef } from '../pathAliases'
import { userAbsPath } from '../../lib/storage'
import { readLocalFile } from '../../lib/localFiles'
import { updateNodeInStore } from './storeOps'
import { renameFileNodeInStore } from './fileRename'

const PLACEHOLDER_TITLE = /^(untitled(\s|$)|new super\s*(document|doc)?)/i

function superdocFileNode(store: LearnStore, nodeId: string): NodeRecord<'file'> | null {
  const node = store.nodes[nodeId]
  if (!node || node.kind !== 'file') return null
  const data = (node as NodeRecord<'file'>).data
  if (data.fileKind === 'web' || /^https?:/i.test(data.url ?? '')) return null
  if (data.viewer === 'superdoc' || /\.html?$/i.test(data.url ?? '')) {
    return node as NodeRecord<'file'>
  }
  return null
}

function titleOfHtml(html: string): string {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  return m ? m[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() : ''
}

/**
 * Body text length: count only visible characters in `<body>` after stripping
 * scripts, styles, and tags. The whole HTML length cannot be used as chars — an empty
 * shell still has `<head>` / `<body>` tags and would be misjudged as having content.
 */
function contentCharsOfHtml(html: string): number {
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html
  const text = body
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .trim()
  if (text.length) return text.length
  // Pure SVG / canvas experiments may have no text at all: as long as body still has visible structure, it is not an empty shell.
  const hasVisibleMarkup = /<(?!\/?(?:html|head|meta|link|title|body|script|style)\b)[a-z][^>]*>/i.test(body)
  return hasVisibleMarkup ? 1 : 0
}

export interface SuperdocFileSyncOk {
  ok: true
  store: LearnStore
  changed: boolean
  chars: number
  /** Authoritative url after sync (renamed means it is already at the new path); the receipt goes straight to the agent, no more guessing */
  url?: string
  renamed?: boolean
  warnings?: string[]
}

export type SuperdocFileSyncResult = SuperdocFileSyncOk | { ok: false; error: string }

export async function syncSuperdocFileNode(
  store: LearnStore,
  nodeId: string,
): Promise<SuperdocFileSyncResult> {
  const node = superdocFileNode(store, nodeId)
  if (!node) return { ok: false, error: 'This node is not a super document file' }
  const ref = resolveFileUrlRef(node.data.url, { goalId: node.goalId })
  if (!ref) return { ok: false, error: 'The super document path could not be resolved; please re-select the file' }
  const absPath = ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path)
  if (!absPath) return { ok: false, error: 'The super document could not be located on disk' }

  const read = await readLocalFile(absPath)
  if (!read.ok) return { ok: false, error: read.error || 'Failed to read the super document' }
  const html = read.content
  const hasMarker = /<meta[^>]+name=["']unyra-viewer["'][^>]*content=["']superdoc["']/i.test(html)
  if (!hasMarker && node.data.viewer !== 'superdoc') {
    return { ok: false, error: 'This HTML has no unyra-viewer=superdoc marker' }
  }

  const chars = contentCharsOfHtml(html)
  const htmlTitle = titleOfHtml(html)
  const shouldRename = Boolean(htmlTitle) && PLACEHOLDER_TITLE.test(node.title.trim()) && htmlTitle !== node.title.trim()
  const metaOutdated =
    node.data.viewerMeta?.chars !== chars ||
    node.data.contentEmpty !== (chars === 0) ||
    node.data.viewer !== 'superdoc'
  if (!metaOutdated && !shouldRename) return { ok: true, store, changed: false, chars }

  const written = updateNodeInStore(store, node.id, {
    data: {
      viewer: 'superdoc',
      viewerMeta: { ...(node.data.viewerMeta ?? {}), chars },
      contentEmpty: chars === 0,
    },
  })
  if (!written.ok) return { ok: false, error: written.error }

  let nextStore = written.store
  const warnings: string[] = []
  let renamedUrl: string | undefined
  let renamed = false
  if (shouldRename) {
    const r = await renameFileNodeInStore(nextStore, node.id, htmlTitle)
    if (r.ok) {
      nextStore = r.store
      renamed = true
      renamedUrl = r.url
      if (r.warnings?.length) warnings.push(...r.warnings)
    } else {
      // A rename failure must not be treated as 'synced': the node still points at the old name, and next open will fail to find the path
      warnings.push(`Super document was written, but renaming failed: ${r.error}`)
    }
  }
  const afterUrl = (nextStore.nodes[node.id] as NodeRecord<'file'> | undefined)?.data.url
  return {
    ok: true,
    store: nextStore,
    changed: true,
    chars,
    ...(renamedUrl ?? afterUrl ? { url: renamedUrl ?? afterUrl } : {}),
    renamed,
    ...(warnings.length ? { warnings } : {}),
  }
}
