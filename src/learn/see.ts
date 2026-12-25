/**
 * This file owns: the **host implementation of api.see** — turn "what the model hands over"
 * (a network image address, base64, or a given page of a PDF) into an image stored in the
 * goal resource library, and attach it to the **next hop** as a tool image so the model can
 * see it with its own eyes.
 *
 * Why go through the resource library instead of stuffing base64 into the receipt: execute's
 * return value goes over the text channel (safeJson → trimmed to 32k chars); a base64 image
 * in there leaves only a truncated garble and permanently occupies context. Images go through
 * the **image channel** — the exact same route as res.read reading a resource image, ui.capture
 * screenshot, and user pasting: bytes persist as `{goal}/static/{uuid}.{ext}`, the reference
 * (MessageImage) hangs on the return value's images, collected by execute and sent into the
 * next hop as an image segment by the runtime (see AgentToolResult.images in agent/types).
 *
 * Normalization runs before persistence (normalizeImage in learn/images): scale and re-encode
 * when the long edge exceeds 1568 or size is large — same treatment as user pastes. The model
 * wants "see the content clearly"; an 8000px original only costs more by resolution, not one
 * extra visible pixel. PDF pages are already aligned to the 1568 long edge on render (see
 * learn/pdfRender), so normalization usually keeps them as-is.
 *
 * **Only receive "visible" things**: images and PDF pages. A text file's content is already
 * text; res.read / workspace.read read it cheaper than an attachment. Audio and other
 * binaries have no uniform attachable content segment (the neutral content layer has only
 * text / image, see ai/content), so they are not done.
 */

import type { MessageImage } from '../agent/types'
import type { LearnStore } from './types'
import type { SeeRequest } from '../agent/tools'
import { MAX_TOOL_IMAGES } from '../agent/types'
import {
  addResource,
  findByHash,
  findResource,
  goalStaticDir,
  hashBytes,
  makeResource,
  patchResource,
  resourceRel,
} from './static'
import { blobToDataUrl, MAX_SOURCE_BYTES, MIME_EXT, normalizeImage, rememberImage } from './images'
import { renderPdfPages } from './pdfRender'
import { readUserBinary, writeUserImage } from '../lib/storage'
import { parseAlias, resolveAliasUserRel } from './pathAliases'
import { native } from '../lib/native'
import { t } from '../i18n'

export type SeeResult =
  | {
      ok: true
      /** Resource uuid of the first image (visible in res.list; referenced in a document as ![caption](moji:static/<uuid>)) */
      uuid: string
      /** All uuids when multiple (PDF multi-page) */
      uuids?: string[]
      /** PDF page number actually rendered (1-based) */
      pages?: number[]
      rel: string
      name: string
      mime: string
      bytes: number
      note: string
      /** Collected by execute, attached to the next hop by the runtime; does not enter the receipt text (see file header) */
      images: MessageImage[]
    }
  | { ok: false; error: string; images?: undefined }

/** A 12MB original folds to about 4/3 as base64: beyond this length it cannot be a viewable image; block before decoding */
const MAX_BASE64_CHARS = MAX_SOURCE_BYTES + (MAX_SOURCE_BYTES >> 1)

/** Resolve `@files/...` / `@goal/...` style aliases to a user-relative path; plain paths pass through. */
function resolveSeeUserRel(raw: string, goalId: string): string {
  const trimmed = raw.trim()
  if (!parseAlias(trimmed)) return trimmed
  return resolveAliasUserRel(trimmed, { goalId }) ?? trimmed
}

/** Max PDF pages rendered per see: same line as the per-orchestration image cap in execute */
const MAX_PDF_PAGES = MAX_TOOL_IMAGES

/** Recognize the image format from decoded bytes; null if unrecognized (caller reports error) */
function sniffImageMime(head: Uint8Array): string | null {
  const u8 = head instanceof Uint8Array ? head : new Uint8Array(head)
  if (u8.length >= 8 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47) return 'image/png'
  if (u8.length >= 3 && u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'image/jpeg'
  if (u8.length >= 6 && u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46) return 'image/gif'
  if (
    u8.length >= 12 &&
    u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 &&
    u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50
  ) {
    return 'image/webp'
  }
  if (u8.length >= 2 && u8[0] === 0x42 && u8[1] === 0x4d) return 'image/bmp'
  return null
}

/** PDF magic number: %PDF- */
function isPdfBytes(head: Uint8Array): boolean {
  return head.length >= 5 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46
}

export function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const raw = atob(b64)
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

/** Extract a presentable display name from a network address: take the last path segment, strip query string and impurities before the extension */
function nameFromUrl(url: string): string {
  try {
    const u = new URL(url)
    const seg = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '').trim()
    if (seg) return seg.replace(/\.(pdf|png|jpe?g|webp|gif|bmp)$/i, '').slice(0, 60)
  } catch {
    // Not a legal URL: the main process reports "address unreadable"; here it affects only the display name
  }
  return ''
}

/** see's persistence pipeline: normalize → fingerprint dedup → write disk → register → enter cache. Images and PDF pages share this segment */
export async function saveSeenImage(
  deps: { getLatest: () => LearnStore; set: (store: LearnStore) => void; goalId: () => string },
  input: {
    bytes: Uint8Array
    mime: string
    name: string
    caption?: string
    order?: number
    /**
     * Minimum acceptable edges (only used by `web.images` when picking pictures off the web):
     * icons, tracking pixels and thumbnails are rejected before anything is written to disk.
     */
    minWidth?: number
    minHeight?: number
  },
): Promise<{ ok: true; image: MessageImage; reused: boolean } | { ok: false; error: string; code?: 'tooSmall' }> {
  let blob: Blob
  let dataUrl: string
  let mime = input.mime
  let width: number | undefined
  let height: number | undefined
  try {
    const normalized = await normalizeImage(new Blob([input.bytes as BlobPart], { type: mime }))
    if ('error' in normalized) return { ok: false, error: normalized.error }
    blob = normalized.blob
    dataUrl = await blobToDataUrl(normalized.blob)
    mime = normalized.mime
    width = normalized.width
    height = normalized.height
  } catch (err) {
    return { ok: false, error: t('Processing the image failed: {0}', err instanceof Error ? err.message : String(err)) }
  }
  // Size gate runs on the normalized dimensions (before any disk write), so a 40×40 icon never
  // ends up in the goal library
  if (
    (input.minWidth !== undefined && (width ?? 0) < input.minWidth) ||
    (input.minHeight !== undefined && (height ?? 0) < input.minHeight)
  ) {
    return {
      ok: false,
      code: 'tooSmall',
      error: `The image is too small to be an illustration (${width ?? '?'}×${height ?? '?'})`,
    }
  }
  const finalBytes = new Uint8Array(await blob.arrayBuffer())

  const store0 = deps.getLatest()
  const goalId = deps.goalId()
  const dir = goalStaticDir(store0, goalId)
  if (!dir) return { ok: false, error: t('The folder for this goal could not be found; the image cannot be saved') }

  const hash = await hashBytes(finalBytes)
  const dup = findByHash(store0, goalId, hash)
  if (dup) {
    const rel = resourceRel(store0, goalId, dup)
    if (!rel) return { ok: false, error: t('The image matches the existing resource "{0}" but its file cannot be read; try again or use another image', dup.name) }
    // Same bytes already in hand: enter the cache along the way, so the next hop fetching the image need not read disk again
    if ((input.caption !== undefined || input.order !== undefined) && (!dup.caption || dup.order === undefined)) {
      deps.set(patchResource(store0, goalId, dup.uuid, {
        ...(input.caption !== undefined && !dup.caption ? { caption: input.caption.trim() } : {}),
        ...(input.order !== undefined && dup.order === undefined ? { order: input.order } : {}),
      }))
    }
    const comma = dataUrl.indexOf(',')
    rememberImage(rel, { mime, data: dataUrl.slice(comma + 1), url: dataUrl })
    return {
      ok: true,
      reused: true,
      image: { id: dup.uuid, rel, name: dup.name, mime, bytes: dup.bytes, width, height },
    }
  }

  const uuid = crypto.randomUUID()
  const ext = MIME_EXT[mime] ?? 'png'
  const rel = dir + '/' + uuid + '.' + ext
  if (!(await writeUserImage(rel, dataUrl))) {
    return { ok: false, error: t('Failed to save the image (the manifest is unchanged)') }
  }
  const resource = makeResource({ uuid, name: input.name, ext, bytes: blob.size, hash, type: 'binary', caption: input.caption, order: input.order })
  deps.set(addResource(store0, goalId, resource))
  // The just-saved image is already in hand: enter the cache, this hop's request and thumbnail need no disk read again
  const comma = dataUrl.indexOf(',')
  rememberImage(rel, { mime, data: dataUrl.slice(comma + 1), url: dataUrl })

  return {
    ok: true,
    reused: false,
    image: { id: uuid, rel, name: input.name, mime, bytes: blob.size, width, height },
  }
}

/**
 * see's host implementation. createSeeOps only does assembly (same discipline as
 * createWorkspaceOps: store and goalId are captured fresh in closure; this module does not run
 * naked in the Node probe — it needs DOM and the native bridge).
 */
export function createSeeOps(deps: {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  goalId: () => string
}): (input: SeeRequest) => Promise<SeeResult> {
  return async (input: SeeRequest): Promise<SeeResult> => {
    const name = (input.name ?? '').trim()
    const pdfRef = (input.pdf ?? '').trim()
    if (pdfRef) return seePdf(deps, pdfRef, input.page, name, input.caption, input.order)
    return seeImage(deps, input, name)
  }
}

/* ---------- Image branch (URL / data URL / bare base64) ---------- */

async function seeImage(
  deps: { getLatest: () => LearnStore; set: (store: LearnStore) => void; goalId: () => string },
  input: SeeRequest,
  name: string,
): Promise<SeeResult> {
  /* ---------- 1. Get raw bytes ---------- */
  let bytes: Uint8Array | null = null
  let mime = (input.mime ?? '').trim().toLowerCase()
  let label = name
  const raw = (input.raw ?? '').trim()
  const url = (input.url ?? '').trim()
  const b64 = (input.base64 ?? '').replace(/\s+/g, '')

  try {
    if (/^https?:\/\//i.test(url) || /^https?:\/\//i.test(raw)) {
      // Network image: the main process fetches bytes (renderer fetch is blocked by CORS and CSP, see electron/web)
      const target = /^https?:\/\//i.test(url) ? url : raw
      const res = await native().web.fetchBinary(target)
      if (!res.ok) return { ok: false, error: res.error }
      bytes = base64ToBytes(res.dataUrl.slice(res.dataUrl.indexOf(',') + 1))
      if (!bytes) return { ok: false, error: t('Failed to decode the image bytes') }
      if (!label) label = nameFromUrl(res.finalUrl)
    } else if (/^data:image\//i.test(raw) || /^data:image\//i.test(url)) {
      // data URL: mime is in the prefix
      const target = /^data:image\//i.test(raw) ? raw : url
      const comma = target.indexOf(',')
      if (comma < 0) return { ok: false, error: t('This is not a valid data URL') }
      if (!mime) mime = target.slice(5, target.indexOf(';') < 0 ? comma : target.indexOf(';')).trim()
      bytes = base64ToBytes(target.slice(comma + 1))
      if (!bytes) return { ok: false, error: t('The image data is not valid base64') }
    } else if (
      raw.startsWith('moji:static/') ||
      url.startsWith('moji:static/') ||
      (raw && findResource(deps.getLatest(), deps.goalId(), raw.trim())) ||
      (url && findResource(deps.getLatest(), deps.goalId(), url.trim()))
    ) {
      // moji:static/<uuid> protocol reference, or an image resource already in the goal library
      const ref = raw.startsWith('moji:static/')
        ? raw.slice('moji:static/'.length).trim()
        : url.startsWith('moji:static/')
          ? url.slice('moji:static/'.length).trim()
          : (raw || url).trim()
      const store = deps.getLatest()
      const gid = deps.goalId()
      const res = findResource(store, gid, ref)
      if (!res) {
        return {
          ok: false,
          error: `Image not found in library for reference "${raw || url}". Check existing static resources in the resource library UI.`,
        }
      }
      const rel = resourceRel(store, gid, res)
      if (!rel) return { ok: false, error: `Cannot read file for resource "${res.name}" (in manifest, missing on disk).` }
      const dataUrl = await readUserBinary(rel)
      if (!dataUrl) return { ok: false, error: `Cannot read file for resource "${res.name}" (no data on disk).` }
      const comma = dataUrl.indexOf(',')
      bytes = comma >= 0 ? base64ToBytes(dataUrl.slice(comma + 1)) : null
      if (!bytes) return { ok: false, error: t('Failed to decode the image bytes') }
      const sniffedMime = sniffImageMime(bytes) || (res.ext ? `image/${res.ext}` : 'image/png')
      if (!mime) mime = sniffedMime
      if (!label) label = res.name

      // Update metadata (caption / order) of an existing resource
      if ((input.caption !== undefined || input.order !== undefined) && (!res.caption || res.order === undefined)) {
        deps.set(
          patchResource(store, gid, res.uuid, {
            ...(input.caption !== undefined && !res.caption ? { caption: input.caption.trim() } : {}),
            ...(input.order !== undefined && res.order === undefined ? { order: input.order } : {}),
          }),
        )
      }
      rememberImage(rel, { mime, data: dataUrl.slice(comma + 1), url: dataUrl })

      const img: MessageImage = {
        id: res.uuid,
        rel,
        name: label,
        mime,
        bytes: res.bytes || bytes.byteLength,
      }
      return {
        ok: true,
        uuid: res.uuid,
        rel,
        name: img.name,
        mime: img.mime,
        bytes: img.bytes,
        note:
          `Image mounted from library into your next step (${img.name}); you will see it directly. To reference it in a document write ![desc](moji:static/${res.uuid}).`,
        images: [img],
      }
    } else if (raw || url || b64) {
      // Check whether it is a relative file path (e.g. a local image path in the user / workspace,
      // or an alias path like `@files/temp/photo.png` resolved against the current goal)
      const candidatePath = (raw || url).trim()
      let diskDataUrl: string | null = null
      if (candidatePath && !b64 && !candidatePath.includes('\n') && candidatePath.length < 500) {
        try {
          diskDataUrl = await readUserBinary(resolveSeeUserRel(candidatePath, deps.goalId()))
        } catch {
          // Not a local file, continue the base64 logic
        }
      }

      if (diskDataUrl) {
        const comma = diskDataUrl.indexOf(',')
        bytes = comma >= 0 ? base64ToBytes(diskDataUrl.slice(comma + 1)) : null
        if (!bytes) return { ok: false, error: t('Failed to decode the image bytes') }
        if (!label) label = candidatePath.split('/').pop() || 'Local image'
      } else {
        // Bare base64: block size first (avoid decoding tens of millions of chars only to find the limit exceeded)
        const payload = b64 || raw.slice(raw.indexOf(',') + 1)
        if (payload.length > MAX_BASE64_CHARS) {
          return { ok: false, error: t('The image is over 12 MB — use a smaller one or compress it first') }
        }
        bytes = base64ToBytes(payload)
        if (!bytes) return { ok: false, error: t('The image data is not valid base64') }
      }
      if (!mime || !mime.startsWith('image/')) mime = sniffImageMime(bytes) ?? ''
    } else {
      return {
        ok: false,
        error:
          'see requires an image or a PDF: api.see(\'https://…/image.png\'), api.see(\'moji:static/<uuid>\'), api.see({ pdf: \'https://…/paper.pdf\', page: 3 }), ' +
          "api.see({ base64: '…', mime: 'image/png', name: 'name' }).",
      }
    }
  } catch (err) {
    return { ok: false, error: t('Fetching the image failed: {0}', err instanceof Error ? err.message : String(err)) }
  }

  if (!bytes || !bytes.byteLength) return { ok: false, error: t('The image data is empty') }
  if (!mime || !mime.startsWith('image/')) mime = sniffImageMime(bytes) ?? ''
  if (!mime) return { ok: false, error: t('This is not a recognizable image') }
  if (bytes.byteLength > MAX_SOURCE_BYTES) {
    return { ok: false, error: t('The image is over 12 MB — use a smaller one or compress it first') }
  }
  if (!label) label = 'Base64 image'

  /* ---------- 2. Persist and attach to the next hop ---------- */
  const saved = await saveSeenImage(deps, { bytes, mime, name: label, caption: input.caption, order: input.order })
  if (!saved.ok) return { ok: false, error: saved.error }
  const img = saved.image
  return {
    ok: true,
    uuid: img.id,
    rel: img.rel,
    name: img.name,
    mime: img.mime,
    bytes: img.bytes,
    note:
      'Image saved to library (' + img.name + ', ' + Math.round(img.bytes / 1024) + ' KB)' +
      (saved.reused ? ' (identical to an existing resource; reused it)' : '') +
      ' and attached to your next step; you will see it directly. To reference it in a document write ![desc](moji:static/' + img.id + ').',
    images: [img],
  }
}

/* ---------- PDF branch (URL / moji:static/<uuid> / user relative path) ---------- */

async function seePdf(
  deps: { getLatest: () => LearnStore; set: (store: LearnStore) => void; goalId: () => string },
  pdfRef: string,
  page: number | number[] | undefined,
  name: string,
  caption?: string,
  order?: number,
): Promise<SeeResult> {
  /* ---------- 1. Page number normalization ---------- */
  const list = Array.isArray(page) ? page : page !== undefined ? [page] : [1]
  const pages = [...new Set(list.map((n) => Math.floor(Number(n)))) ]
    .filter((n) => Number.isFinite(n) && n >= 1)
    .sort((a, b) => a - b)
  if (!pages.length) return { ok: false, error: 'page must be 1-based page number(s) (single or array), e.g. page: 3 or page: [1, 2].' }
  if (pages.length > MAX_PDF_PAGES) {
    return {
      ok: false,
      error: 'At most ' + MAX_PDF_PAGES + ' pages per call (attachment limit). Split page into multiple calls, viewing the most needed pages first.',
    }
  }

  /* ---------- 2. Get PDF bytes ---------- */
  let bytes: Uint8Array | null = null
  let label = name
  try {
    if (/^https?:\/\//i.test(pdfRef)) {
      const res = await native().web.fetchBinary(pdfRef)
      if (!res.ok) return { ok: false, error: res.error }
      bytes = base64ToBytes(res.dataUrl.slice(res.dataUrl.indexOf(',') + 1))
      if (!bytes) return { ok: false, error: t('Failed to decode the image bytes') }
      if (!label) label = nameFromUrl(res.finalUrl)
    } else {
      // moji:static/<uuid>, bare uuid, or a "relative to current user" path (workspaceDir from node.paths(), etc.)
      const uuid = pdfRef.startsWith('moji:static/') ? pdfRef.slice('moji:static/'.length).trim() : pdfRef.trim()
      const res = findResource(deps.getLatest(), deps.goalId(), uuid)
      if (res) {
        const rel = resourceRel(deps.getLatest(), deps.goalId(), res)
        if (!rel) return { ok: false, error: 'Cannot read file for resource "' + res.name + '" (in manifest, missing on disk).' }
        const dataUrl = await readUserBinary(rel)
        if (!dataUrl) return { ok: false, error: 'Cannot read file for resource "' + res.name + '" (in manifest, missing on disk).' }
        bytes = base64ToBytes(dataUrl.slice(dataUrl.indexOf(',') + 1))
        if (!label) label = res.name
      } else {
        const targetRel = resolveSeeUserRel(uuid, deps.goalId())
        const dataUrl = await readUserBinary(targetRel)
        if (!dataUrl) {
          return {
            ok: false,
            error:
              'PDF not found: ' + pdfRef + '. pdf accepts an http(s) URL, a library reference moji:static/<uuid>' +
              ' (check with res.list() first), a user-relative file path, or an alias such as @files/temp/<name>.pdf.',
          }
        }
        bytes = base64ToBytes(dataUrl.slice(dataUrl.indexOf(',') + 1))
      }
    }
  } catch (err) {
    return { ok: false, error: t('Fetching the image failed: {0}', err instanceof Error ? err.message : String(err)) }
  }
  if (!bytes || !bytes.byteLength) return { ok: false, error: 'PDF data is empty' }
  if (!isPdfBytes(bytes)) {
    return { ok: false, error: t('This is not a PDF (header is not %PDF-)') }
  }
  if (!label) label = 'PDF'

  /* ---------- 3. Render + persist ---------- */
  const rendered = await renderPdfPages(bytes, pages)
  if (!rendered.ok) return { ok: false, error: rendered.error }

  const images: MessageImage[] = []
  const uuids: string[] = []
  for (const p of rendered.pages) {
    const saved = await saveSeenImage(deps, { bytes: p.bytes, mime: 'image/png', name: label + '-page-' + p.page, caption, order: order !== undefined ? order + p.page - 1 : undefined })
    if (!saved.ok) {
      return {
        ok: false,
        error: 'Failed to save page ' + p.page + ' to library: ' + saved.error +
          (uuids.length ? ' (earlier pages saved: ' + uuids.join(', ') + ')' : ''),
      }
    }
    images.push(saved.image)
    uuids.push(saved.image.id)
  }

  const first = images[0]
  const refHint = images.map((img) => img.name + ' → ![desc](moji:static/' + img.id + ')').join('; ')
  return {
    ok: true,
    uuid: first.id,
    uuids,
    pages: rendered.pages.map((p) => p.page),
    rel: first.rel,
    name: first.name,
    mime: first.mime,
    bytes: first.bytes,
    note:
      'This PDF has ' + rendered.total + ' pages; rendered page ' + rendered.pages.map((p) => p.page).join(', ') +
      ' as images and attached them to your next step (' + images.length + ' image(s)). ' +
      'It only renders pages and provides no text layer — to quote text verbatim, ask the user to paste it or put the file in the workspace. ' +
      'To reference page screenshots in a document: ' + refHint + '.',
    images,
  }
}
