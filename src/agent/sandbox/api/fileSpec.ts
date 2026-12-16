/**
 * Agent API for the content-generation spec library.
 *
 * The role layer only exposes `fileSpec.list` (catalog); the work layer additionally has
 * `fileSpec.get` (full schema / writing guide) and `fileSpec.validate` (self-check after
 * generation).
 *
 * The validator reads real files, so SandboxOptions.paths() is needed here to resolve
 * @files / @workspace; the static specs themselves remain a registry and do not read or write
 * the store.
 */

import { getFileContentSpec, listFileContentSpecs } from '../../../learn/fileContent/specs'
import { validateFileContent } from '../../../learn/fileContent/validators'
import { resolveFileUrlRef } from '../../../learn/pathAliases'
import { userAbsPath } from '../../../lib/storage'
import { getNativeFiles } from './native'
import { wrapApi } from '../wrap'
import { asRecord, asText } from '../refs'
import type { SandboxCall, SandboxOptions } from '../types'

function pathOf(raw: string, opts: SandboxOptions): string | null {
  const ref = resolveFileUrlRef(raw, {
    goalId: opts.paths?.()?.goalId ?? null,
    nodeId: opts.paths?.()?.nodeId ?? null,
  })
  if (!ref) return null
  return ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path)
}

/** Files that are auto-renamed from the content title: validating against the old path will hit ENOENT, so an actionable next step must be given */
function isAutoRenameExt(p: string): boolean {
  return /\.(?:exam|lesson)\.xml$/i.test(p) || /\.html?$/i.test(p)
}

const MISSING_HINT =
  'If this file was just written, it may have been auto-renamed from its content title: read data.url back via api.node.get, or pass node directly so the validator reads the node\'s current path.'

export function installFileSpec(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  wrapApi(api, 'fileSpec.list', () => ({
    ok: true,
    specs: listFileContentSpecs(),
    hint: 'The list gives only type / extensions / suggested agent; before writing call api.fileSpec.get(id) for full schema, workflow text, and writing guide; after writing self-check with api.fileSpec.validate (work layer).',
  }), log)

  wrapApi(api, 'fileSpec.get', (args) => {
    const raw = args[0]
    const id = (typeof raw === 'string' ? raw : asText(asRecord(raw).id)).trim()
    if (!id.trim()) {
      return { ok: false, error: 'Missing id; call api.fileSpec.list() first to see available types' }
    }
    const spec = getFileContentSpec(id)
    if (!spec) {
      return {
        ok: false,
        error: `No content-generation spec for "${id}"`,
        available: listFileContentSpecs().map((s) => s.id),
      }
    }
    return { ok: true, spec }
  }, log)

  wrapApi(api, 'fileSpec.validate', async (args) => {
    const o = asRecord(args[0])
    const id = asText(o.id ?? o.spec).trim().toLowerCase()
    if (!id) return { ok: false, error: 'Missing id; pass superdoc / classroom / exam from list' }
    const spec = getFileContentSpec(id)
    if (!spec) {
      return { ok: false, error: `No content-generation spec for "${id}"`, available: listFileContentSpecs().map((s) => s.id) }
    }

    const inline = typeof o.content === 'string' ? o.content : null
    /*
     * url takes priority, then node: the node is the source of truth for the path. The content
     * title auto-renames the file, so validating against the old path after writing will hit
     * ENOENT — passing a node lets this code read the node's current data.url itself.
     */
    const rawNode = asText(o.node ?? o.nodeId).trim()
    let rawUrl = asText(o.url ?? o.path).trim()
    let urlFromNode = false
    if (!rawUrl && rawNode) {
      const resolved = opts.resolveNode(rawNode)
      if (!resolved.ok) return { ok: false, error: resolved.message }
      const node = opts.nodes?.getNode(resolved.ref.id) as { data?: { url?: unknown } } | undefined
      const nodeUrl = String(node?.data?.url ?? '').trim()
      if (!nodeUrl) {
        return { ok: false, error: `Node "${rawNode}" has no bound local file path; pass a concrete file via url instead` }
      }
      rawUrl = nodeUrl
      urlFromNode = true
    }
    if (!inline && !rawUrl) {
      return { ok: false, error: 'Missing content, url, or node; after generation pass the node\'s current url (or node directly) so the validator reads the real file' }
    }

    let content = inline
    if (content === null) {
      const abs = pathOf(rawUrl, opts)
      if (!abs) return { ok: false, error: `Cannot resolve file path: ${rawUrl}` }
      const nf = getNativeFiles()
      if (!nf) return { ok: false, error: 'No native file channel in this environment; cannot read the file to validate' }
      const read = await nf.read(abs, { encoding: 'utf8', maxBytes: 8 * 1024 * 1024 })
      if (!read?.ok) {
        return { ok: false, error: `${read?.error || 'Failed to read file'}: ${rawUrl}${isAutoRenameExt(abs) ? '. ' + MISSING_HINT : ''}` }
      }
      content = asText(read.content)
    }

    const checked = validateFileContent(spec.id, content)
    return {
      ok: checked.ok,
      id: spec.id,
      valid: checked.ok,
      errors: checked.errors,
      warnings: checked.warnings,
      stats: checked.stats,
      summary: checked.summary,
      ...(rawUrl ? { url: rawUrl } : {}),
      ...(urlFromNode ? { urlFrom: 'node' as const } : {}),
    }
  }, log)
}
