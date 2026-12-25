/**
 * Two binary channels: images for chat bubbles (extension allowlist) and arbitrary files for the
 * resource library (extension only hints the mime). Both cross IPC via base64 data URL.
 */
import fsp from 'node:fs/promises'
import path from 'node:path'
// The message function here is called tr; the const t = target(rel) below would shadow it
import { t as tr } from '../i18n'
import { target } from './files'
import { errText, isMissing, type Result } from './settings'

/* ---------- Images (binary) ---------- */

/**
 * Images are always persisted as **real binary**, crossing IPC as a base64 data URL on read/write.
 *
 * Why not store base64 as text: images are the user's own material; once in the data directory they
 * should be a png that opens on double-click, not a base64 text blob; reads/writes also save ~33%
 * volume. Why not pass a Buffer directly: only structured cloning crosses renderer/main process, and
 * the data URL is the simplest shape (this is how the browser itself exposes canvas results).
 */
const MAX_IMAGE_BYTES = 16 * 1024 * 1024

/** Only these image extensions are accepted: no other binary may be written through this channel */
const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
}

const DATA_URL_RE = /^data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/=]*)$/

/** Write an image; rel must end in an image extension and the content must be a base64 data URL */
export async function writeImage(rel: unknown, dataUrl: unknown): Promise<Result> {
  const t = target(rel)
  if ('error' in t) return { ok: false, error: t.error }
  if (!IMAGE_MIME[path.extname(t.full).toLowerCase()]) return { ok: false, error: tr('Only image files can be written here') }
  if (typeof dataUrl !== 'string') return { ok: false, error: tr('Invalid image data') }
  const matched = DATA_URL_RE.exec(dataUrl.trim())
  if (!matched) return { ok: false, error: tr('The image data is not a base64 data URL') }
  const buf = Buffer.from(matched[2], 'base64')
  if (!buf.length) return { ok: false, error: tr('The image data is empty') }
  if (buf.length > MAX_IMAGE_BYTES) return { ok: false, error: tr('The image is over 16MB') }
  try {
    await fsp.mkdir(path.dirname(t.full), { recursive: true })
    await fsp.writeFile(t.full, buf)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/** Read an image, return a data URL; dataUrl is null when the file is missing (not an error) */
export async function readImage(
  rel: unknown,
): Promise<{ ok: true; dataUrl: string | null } | { ok: false; error: string }> {
  const t = target(rel)
  if ('error' in t) return { ok: false, error: t.error }
  const mime = IMAGE_MIME[path.extname(t.full).toLowerCase()]
  if (!mime) return { ok: false, error: tr('Only image files can be read here') }
  try {
    const buf = await fsp.readFile(t.full)
    return { ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}` }
  } catch (err) {
    if (isMissing(err)) return { ok: true, dataUrl: null }
    return { ok: false, error: errText(err) }
  }
}

/* ---------- Generic binary (resource library) ---------- */

/**
 * Resource-library channel: files of any type, crossing IPC as a base64 data URL on read/write alike
 * (why data URL rather than Buffer: see the image channel note above — same reason).
 *
 * Separate from the image channel because the **semantics** differ, not the content: the image channel
 * serves chat bubbles, and the extension allowlist is its feature (blocking "writing an exe to the
 * avatar path"). The resource library is where the user places their own material; pdf / zip / mp3
 * should all fit in, so there is no extension limit and unrecognized types go as octet-stream — store
 * and retrieve, opening is left to the system.
 *
 * The cap is twice the image cap: images go into model context, while resource-library files just sit
 * on disk until opened.
 */
const MAX_BINARY_BYTES = 32 * 1024 * 1024

/**
 * Extension → mime. Only list what is actually used: the table's job is to give previews and
 * downloads a decent type; enumerating every known type is pointless. Anything absent goes
 * octet-stream, and browsers/systems treat octet-stream as "download", which is the right home for
 * unknown types.
 *
 * Deliberately not reusing IMAGE_MIME above: that table is an **allowlist** (absent means write
 * rejected); this one is a **lookup** (absent still writes, just reads back as octet-stream). The
 * semantics differ; merging them would obscure "why svg can enter the library but not the avatar".
 */
const BINARY_MIME: Record<string, string> = {
  // Images
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  // Documents
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.xml': 'application/xml',
  '.html': 'text/html',
  // Archives
  '.zip': 'application/zip',
  // Audio / video
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

/**
 * Extensions outside the table but **confirmed plain text** fall back to text/plain on read.
 *
 * Separate from octet-stream below because downstream behavior differs completely: text/plain is
 * previewed as text, while octet-stream's home is "download". Files like .log / .ini / .ts falling
 * into the latter give the user only a download prompt even though they are plain readable text. The
 * table stops at "enough": the real criterion is content, not extension; this only backs up common
 * ones.
 */
const TEXT_EXT = new Set([
  '.log',
  '.ini',
  '.toml',
  '.conf',
  '.cfg',
  '.properties',
  '.env',
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.css',
  '.scss',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.sh',
  '.bat',
  '.ps1',
  '.sql',
  '.srt',
  '.vtt',
])

/** Fallback type when neither recognized nor text-like; singled out so the read path shows at a glance "there is no allowlist here" */
const FALLBACK_MIME = 'application/octet-stream'

/**
 * Write binary of any extension; rel has no extension limit, content must be a base64 data URL.
 *
 * The mime declared in the data URL is not validated: the same bytes can have several defensible
 * readings; persistence keeps only bytes, and **the extension is the single source of truth** (mime is
 * inferred from it on read). Inferring on both sides and requiring agreement would eventually stall on
 * some file whose extension the user edited by hand.
 */
export async function writeBinary(rel: unknown, dataUrl: unknown): Promise<Result> {
  const t = target(rel)
  if ('error' in t) return { ok: false, error: t.error }
  if (typeof dataUrl !== 'string') return { ok: false, error: tr('Invalid data') }
  const matched = DATA_URL_RE.exec(dataUrl.trim())
  if (!matched) return { ok: false, error: tr('The data is not a base64 data URL') }
  const buf = Buffer.from(matched[2], 'base64')
  // Empty content is valid: a newly created Markdown / txt / tex is a 0-byte file to begin with.
  // This layer does not judge whether an empty file makes sense; otherwise blank-file nodes could never be created.
  if (buf.length > MAX_BINARY_BYTES) return { ok: false, error: tr('The file is over 32MB') }
  try {
    await fsp.mkdir(path.dirname(t.full), { recursive: true })
    await fsp.writeFile(t.full, buf)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errText(err) }
  }
}

/** Read binary of any extension, return a data URL; mime inferred from the extension; dataUrl is null when the file is missing (not an error) */
export async function readBinary(
  rel: unknown,
): Promise<{ ok: true; dataUrl: string | null } | { ok: false; error: string }> {
  const t = target(rel)
  if ('error' in t) return { ok: false, error: t.error }
  const ext = path.extname(t.full).toLowerCase()
  const mime = BINARY_MIME[ext] ?? (TEXT_EXT.has(ext) ? 'text/plain' : FALLBACK_MIME)
  try {
    const buf = await fsp.readFile(t.full)
    return { ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}` }
  } catch (err) {
    if (isMissing(err)) return { ok: true, dataUrl: null }
    return { ok: false, error: errText(err) }
  }
}
