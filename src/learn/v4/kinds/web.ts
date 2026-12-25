/**
 * web (web node) — a card for a web page itself; **no longer a fileKind of file**.
 *
 * Why a separate kind:
 * - The "binding" semantics of a page differ from a file. A file can switch path / url; a
 *   page, once chosen, is fixed — a changed address is another thing, and should not drift
 *   on the same card. So url is written only at creation, and `validateUpdate` explicitly
 *   rejects rewriting (this rule lives here, not relying on caller discipline).
 * - A page grows content on its own: after load it writes back title and favicon, and has a
 *   body snapshot and page screenshot. These fields are part of "this card being
 *   self-contained": they persist with the node and travel with the topology diagram.
 *
 * On canvas it shows the page screenshot (low-quality JPEG) under the title row when one exists;
 * without a screenshot it stays the height of a plain card. The url is not shown.
 */

import type { NodeKindSpec } from '../types'
import type { WebData } from '../model'
import { CARD_H, webCardHeight, WEB_CARD_W } from '../canvasMetrics'
import { isRecord, trimmed } from './shared'

const URL_RE = /^(https?):\/\/\S+$/i

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/** Normalize input into WebData: everything except url is optional, and all follow "new wins, old falls back" */
function toData(raw: unknown, prev: WebData | null): WebData {
  const src = isRecord(raw) ? raw : {}
  return {
    url: (typeof src.url === 'string' ? src.url : (prev?.url ?? '')).trim(),
    ...(src.titleCustomized === true || (src.titleCustomized === undefined && prev?.titleCustomized)
      ? { titleCustomized: true }
      : {}),
    ...(str(src.icon) ?? prev?.icon ? { icon: (str(src.icon) ?? prev?.icon) as string } : {}),
    ...(str(src.shot) ?? prev?.shot ? { shot: (str(src.shot) ?? prev?.shot) as string } : {}),
    ...(typeof (src.shotAspect ?? prev?.shotAspect) === 'number'
      ? { shotAspect: (src.shotAspect ?? prev?.shotAspect) as number }
      : {}),
    ...(typeof (src.shotAt ?? prev?.shotAt) === 'number' ? { shotAt: (src.shotAt ?? prev?.shotAt) as number } : {}),
    ...(typeof (src.cachedContent ?? prev?.cachedContent) === 'string'
      ? { cachedContent: (src.cachedContent ?? prev?.cachedContent) as string }
      : {}),
    ...(typeof (src.cachedAt ?? prev?.cachedAt) === 'number' ? { cachedAt: (src.cachedAt ?? prev?.cachedAt) as number } : {}),
    ...((): { annotationIds?: string[] } => {
      const raw = Array.isArray(src.annotationIds) ? src.annotationIds : prev?.annotationIds
      if (!Array.isArray(raw)) return {}
      const ids = raw.filter((id): id is string => typeof id === 'string' && !!id)
      return ids.length ? { annotationIds: ids } : {}
    })(),
  }
}

export const webKindSpec: NodeKindSpec<'web'> = {
  kind: 'web',
  label: 'Web page',

  createData(input) {
    const data = toData(input, null)
    /*
     * The address **may be empty**: dragged out of the top node list, it is a "to be bound"
     * web card; the address is entered in the input box on the card face (locked once written,
     * see validateUpdate). A blank card entity must be meaningful, so this only checks "if
     * given, it must be http(s)".
     */
    if (!trimmed(data.url)) return { ok: true, data }
    if (!URL_RE.test(data.url)) return { ok: false, error: 'Web node url must be an http(s) link' }
    return { ok: true, data }
  },

  /**
   * Once the url is written it is immutable: this is the most essential difference between
   * web nodes and file nodes (see file header). The only allowed write is "empty →
   * present" — binding the to-be-bound card to an address. To point at another address,
   * create a new card; do not let one card's history drift.
   */
  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'web data must be an object' }
    if (patch.data.url !== undefined) {
      if (typeof patch.data.url !== 'string') return { ok: false, error: 'web url must be a string' }
      const next = trimmed(patch.data.url)
      const bound = trimmed(prev.data.url)
      if (bound && next !== bound) {
        return { ok: false, error: 'Web node url is locked once bound and cannot change; create a new node for another page' }
      }
      if (!bound && !next) return { ok: false, error: 'web url cannot be empty' }
      if (next && !URL_RE.test(next)) return { ok: false, error: 'Web node url must be an http(s) link' }
    }
    return { ok: true, data: toData(patch.data, prev.data) }
  },

  agentDoc: {
    summary:
      'Web node — one web page (url locks on first write and cannot change afterward). Title, favicon, content snapshot, and page screenshot are all persisted with the node and travel with shared topology maps.',
    createFields: 'title, data.url (http(s); can start as a blank card and bind once later)',
    updateFields: 'title, data.url (only when originally empty, bind once), data.icon, data.shot, data.cachedContent',
  },

  toAgentView(node) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      url: node.data.url,
      hasIcon: !!node.data.icon,
      hasShot: !!node.data.shot,
      cached: !!node.data.cachedContent,
      annotations: node.data.annotationIds?.length ?? 0,
    }
  },

  canvas: {
    width: WEB_CARD_W,
    measureHeight(node) {
      // No screenshot yet: keep the card compact instead of reserving an empty screenshot area
      return node.data.shot ? webCardHeight(node.data.shotAspect) : CARD_H
    },
    present(node) {
      return {
        title: node.title,
        // url is not shown: the card face says "which page this is" (title + screenshot), not where it came from
        subtitle: '',
        web: {
          // url is used only for the "to be bound" check (empty string → address input box on the face); the face does not draw it
          url: node.data.url,
          ...(node.data.icon ? { icon: node.data.icon } : {}),
          ...(node.data.shot ? { shot: node.data.shot } : {}),
          ...(node.data.shotAspect ? { shotAspect: node.data.shotAspect } : {}),
        },
      }
    },
  },
}
