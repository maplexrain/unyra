/**
 * superdoc (super-doc node) — an interactive HTML.
 *
 * In V3 it was "a document field plus a `moji:super/{name}` link addressed by name"; from V4 on,
 * the name is just a title, and links find the node by uuid. The limit, non-empty, and other
 * validations are kept as-is.
 */

export const SUPERDOC_MAX_CHARS = 120_000
import type { NodeKindSpec, SuperdocData } from '../types'
import { t } from '../../../i18n'
import { CARD_W, CARD_H } from '../canvasMetrics'
import { isRecord, trimmed } from './shared'

function toData(raw: unknown, prev: SuperdocData | null): SuperdocData {
  const src = isRecord(raw) ? raw : {}
  return { html: typeof src.html === 'string' ? src.html : (prev?.html ?? '') }
}

export const superdocKind: NodeKindSpec<'superdoc'> = {
  kind: 'superdoc',
  label: 'Super document',

  createData(input) {
    const src = isRecord(input) ? input : {}
    const data = toData(input, null)
    // No committed html = blank shell; type / non-empty / limit are checked only when html is explicitly committed
    if (src.html === undefined) return { ok: true, data }
    if (typeof src.html !== 'string') return { ok: false, error: 'superdoc html must be a string' }
    if (!trimmed(data.html)) return { ok: false, error: 'Superdoc html cannot be empty' }
    if (data.html.length > SUPERDOC_MAX_CHARS) {
      return { ok: false, error: `Superdoc exceeds ${SUPERDOC_MAX_CHARS} char limit (currently ${data.html.length})` }
    }
    return { ok: true, data }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'superdoc data must be an object' }
    const next = toData(patch.data, prev.data)
    if (patch.data.html !== undefined) {
      if (typeof patch.data.html !== 'string') return { ok: false, error: 'superdoc html must be a string' }
      if (!trimmed(next.html)) return { ok: false, error: 'Superdoc html cannot be empty' }
      if (next.html.length > SUPERDOC_MAX_CHARS) {
        return { ok: false, error: `Superdoc exceeds ${SUPERDOC_MAX_CHARS} char limit (currently ${next.html.length})` }
      }
    }
    return { ok: true, data: next }
  },

  agentDoc: {
    summary:
      '[Legacy data] Superdocs are now files/superdocs/*.html + a file node with viewer=superdoc; do not create superdoc nodes for new content — node.create will reject it.',
    createFields: 'Legacy read only; for new content use api.files.write + node.create({ kind:"file", data:{ viewer:"superdoc" } })',
    updateFields: 'Legacy read only; for new content edit the file directly (files.write)',
  },

  toAgentView(node) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      html: node.data.html,
      chars: node.data.html.length,
    }
  },

  canvas: {
    width: CARD_W,
    measureHeight() {
      return CARD_H
    },
    present(node, ctx) {
      const html = node.data.html.trim()
      const detached = ctx.isDetached?.(node.id) ?? false
      return {
        title: node.title,
        subtitle: detached
          ? html
            ? t('{0} characters · Detached', html.length)
            : t('Detached · Empty')
          : html
            ? t('{0} characters', html.length)
            : t('Empty'),
        ...(html ? {} : { blank: true }),
      }
    },
  },
}


