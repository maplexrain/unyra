/**
 * Host wiring for free-form cards.
 *
 * Kept out of `toolRig.ts` (already near the 1000-line gate): the registry, the read-only api
 * allowlist and the persistence patch are one cohesive topic. `toolRig` only lends its current
 * sandbox source and hands the resulting `onPosted` to `chat.send`.
 */
import type { ChannelMessage } from '../../agent/types'
import {
  API_RESULT_MAX,
  INTERACTIVE_API_METHODS,
  INTERACTIVE_WRITE_METHODS,
  patchPersistedInteractive,
  registerInteractiveMessage,
  type InteractiveApiCall,
} from './runtime'

export interface InteractiveHost {
  callApi: InteractiveApiCall
  onPosted: (message: ChannelMessage) => void
}

/** Uploads are temp material for an action, not a second document library: cap before base64 hits memory. */
const UPLOAD_MAX_BYTES = 12 * 1024 * 1024
/** Local-image previews are read into the iframe as data: URLs; keep a single image from stalling the card. */
const ASSET_MAX_BYTES = 8 * 1024 * 1024
const MIME_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
}
const EXT_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
}
const LOCAL_IMAGE = /^@(?:files|goal)\//i
const STATIC_IMAGE = /^(?:moji|unyra):static\//i
const IMAGE_EXT = /\.(?:png|jpe?g|webp|gif|bmp)$/i

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function assetName(entry: unknown): string {
  if (typeof entry === 'string') return entry.split(/[\\/]/).pop() ?? entry
  if (!entry || typeof entry !== 'object') return ''
  const name = (entry as { name?: unknown }).name
  return typeof name === 'string' ? (name.split(/[\\/]/).pop() ?? name) : ''
}

/**
 * Legacy `moji:static/<uuid>` is a reference, not a loadable URL. New cards use `@files/…`, which
 * passes through untouched; old cards resolve against the legacy goal static directory (the
 * manifest is not available inside the sandbox, so listing the directory by uuid is the least
 * coupled route). Bare `@goal/static/<uuid>` without an extension is handled the same way.
 */
async function resolveStaticImagePath(groups: Record<string, unknown>, path: string): Promise<string | null> {
  const fromScheme = STATIC_IMAGE.test(path)
  if (!fromScheme && !/^@goal\/static\//i.test(path)) return path
  if (!fromScheme && IMAGE_EXT.test(path)) return path
  const files = groups.files && typeof groups.files === 'object' ? (groups.files as Record<string, unknown>) : null
  if (typeof files?.list !== 'function') return null
  const raw = path.replace(STATIC_IMAGE, '').replace(/^@goal\/static\//i, '').split(/[?#]/, 1)[0] ?? ''
  const base = raw.split('/').filter(Boolean).pop() ?? ''
  if (!base) return null
  const uuid = base.replace(/\.[a-z0-9]+$/i, '')
  const res = (await (files.list as (...a: unknown[]) => unknown)('@goal/static')) as
    | { ok?: boolean; entries?: unknown[]; error?: unknown }
    | undefined
  if (res && res.ok === false) return null
  for (const entry of Array.isArray(res?.entries) ? res.entries : []) {
    const name = assetName(entry)
    if (!name) continue
    if (name === base || name.replace(/\.[a-z0-9]+$/i, '') === uuid) return `@goal/static/${name}`
  }
  return null
}

function uploadName(raw: string): string {
  const base = raw.replace(/[^\w.-]+/g, '_').replace(/^\.+/, '').slice(-80)
  return base || 'upload'
}

function methodsFor(access: string): Record<string, readonly string[]> {
  return access === 'write'
    ? { ...INTERACTIVE_API_METHODS, ...INTERACTIVE_WRITE_METHODS }
    : INTERACTIVE_API_METHODS
}

/**
 * @param source Current sandbox api groups. A function, not a snapshot: setting / node are replaced
 *   during turn assembly, and the card must see the live ones.
 */
export function createInteractiveHost(source: () => Record<string, unknown>): InteractiveHost {
  const saveUpload = async (groups: Record<string, unknown>, payload: unknown): Promise<unknown> => {
    const spec = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
    const base64 = typeof spec.base64 === 'string' ? spec.base64 : ''
    if (!base64) return { ok: false, error: 'message.upload needs a file' }
    if (base64.length > UPLOAD_MAX_BYTES * 1.4) {
      return { ok: false, error: `file is larger than ${Math.round(UPLOAD_MAX_BYTES / 1024 / 1024)} MB` }
    }
    if (!/^[A-Za-z0-9+/=\r\n]+$/.test(base64)) return { ok: false, error: 'message.upload received invalid base64 data' }
    const mime = text(spec.mime).toLowerCase()
    let name = uploadName(text(spec.name) || 'upload')
    if (!/\.[a-z0-9]{2,5}$/i.test(name)) name += MIME_EXT[mime] ?? '.bin'
    const path = `@files/uploads/${Date.now()}-${name}`
    const files = groups.files && typeof groups.files === 'object' ? (groups.files as Record<string, unknown>) : null
    if (typeof files?.write !== 'function') return { ok: false, error: 'file upload is unavailable in this session' }
    const res = await (files.write as (...a: unknown[]) => unknown)(path, base64, { encoding: 'base64' })
    if (res && typeof res === 'object' && (res as { ok?: unknown }).ok === false) return res
    return { ok: true, path: (res as { path?: unknown } | undefined)?.path ?? path }
  }

  const saveUploadUrl = async (groups: Record<string, unknown>, payload: unknown): Promise<unknown> => {
    const spec = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
    const url = text(spec.url)
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'message.uploadUrl needs an http(s) image URL' }
    const fallback = uploadName(url.split('?')[0]?.split('/').pop() || 'remote-image')
    const name = /\.[a-z0-9]{2,5}$/i.test(fallback) ? fallback : `${fallback}.img`
    const path = `@files/uploads/${Date.now()}-${name}`
    const files = groups.files && typeof groups.files === 'object' ? (groups.files as Record<string, unknown>) : null
    if (typeof files?.download !== 'function') return { ok: false, error: 'remote image download is unavailable in this session' }
    const res = await (files.download as (...a: unknown[]) => unknown)(url, path)
    if (res && typeof res === 'object' && (res as { ok?: unknown }).ok === false) return res
    return { ok: true, path: (res as { path?: unknown } | undefined)?.path ?? path }
  }

  const saveAsset = async (groups: Record<string, unknown>, payload: unknown): Promise<unknown> => {
    const spec = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
    let path = text(spec.path)
    if (!LOCAL_IMAGE.test(path) && !STATIC_IMAGE.test(path)) {
      return { ok: false, error: 'message.asset accepts @files/ or legacy @goal/ image paths' }
    }
    const resolved = await resolveStaticImagePath(groups, path)
    if (!resolved) return { ok: false, error: 'the static image was not found in this goal' }
    path = resolved
    const ext = path.split(/[?#]/, 1)[0]?.split('.').pop()?.toLowerCase() ?? ''
    const mime = EXT_MIME[ext]
    if (!mime) return { ok: false, error: 'message.asset accepts PNG, JPEG, WebP, GIF or BMP images' }
    const files = groups.files && typeof groups.files === 'object' ? (groups.files as Record<string, unknown>) : null
    if (typeof files?.read !== 'function') return { ok: false, error: 'local image reading is unavailable in this session' }
    const res = (await (files.read as (...a: unknown[]) => unknown)(path, {
      encoding: 'base64',
      maxBytes: ASSET_MAX_BYTES,
    })) as { ok?: boolean; content?: unknown; error?: unknown } | undefined
    if (res && res.ok === false) return { ok: false, error: String(res.error || 'could not read the image') }
    const content = typeof res?.content === 'string' ? res.content : ''
    if (!content) return { ok: false, error: 'the image is empty or unreadable' }
    if (content.length > ASSET_MAX_BYTES * 1.4) {
      return { ok: false, error: `image is larger than ${Math.round(ASSET_MAX_BYTES / 1024 / 1024)} MB` }
    }
    return `data:${mime};base64,${content}`
  }

  const callApiFor = (access: string): InteractiveApiCall => async (name, args) => {
    if (access === 'none') return { ok: false, error: 'This card has no api access' }
    const methods = methodsFor(access)
    if (name === '__help') {
      return {
        ok: true,
        groups: methods,
        actions: [
          'message.asset(path: @files/... | legacy @goal/...)',
          ...(access === 'write' ? ['message.upload(file)', 'message.uploadUrl(url)'] : []),
        ],
      }
    }
    const groups = source()
    if (name === '__asset') {
      try {
        return await saveAsset(groups, args[0])
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    }
    if (name === '__upload') {
      if (access !== 'write') return { ok: false, error: 'File upload requires interactive.access:"write"' }
      try {
        return await saveUpload(groups, args[0])
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    }
    if (name === '__uploadUrl') {
      if (access !== 'write') return { ok: false, error: 'Remote image upload requires interactive.access:"write"' }
      try {
        return await saveUploadUrl(groups, args[0])
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    }
    const [group, method] = name.split('.')
    if (!group || !method || !methods[group]?.includes(method)) {
      return { ok: false, error: `api.${name} is not available to interactive cards` }
    }
    const groupSource = groups[group]
    const fn = groupSource && typeof groupSource === 'object' ? (groupSource as Record<string, unknown>)[method] : undefined
    if (typeof fn !== 'function') return { ok: false, error: `api.${name} is unavailable in this session` }
    try {
      const value = await (fn as (...a: unknown[]) => unknown)(...args)
      if (value === undefined) return { ok: true }
      const encoded = JSON.stringify(value)
      if (!encoded) return { ok: true }
      if (encoded.length > API_RESULT_MAX) {
        return { ok: false, error: `api.${name} returned too much data; narrow the query` }
      }
      return JSON.parse(encoded) as unknown
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  const callApi = callApiFor('read')
  return {
    callApi,
    onPosted: (message) =>
      registerInteractiveMessage(message, {
        callApi: callApiFor(message.interactive?.access ?? 'read'),
        patch: (next) => patchPersistedInteractive(message.id, next),
      }),
  }
}