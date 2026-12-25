/**
 * Theme share codes: encode a custom theme into a short base62 code and decode it back.
 *
 * Format: `<prefix><payload><check digit>`
 *   - prefix: `U` + codec version digit (e.g. `U1`). Unknown/old versions reject on decode.
 *   - payload: theme `dark` flag + UTF-8 name bytes + every color in `CUSTOM_THEME_COLOR_KEYS`,
 *     packed into one big-endian integer and written in base62 (`0-9A-Za-z`).
 *   - check digit: one base62 character, a weighted checksum over the payload bytes + version.
 *
 * Length budget (see `encodeTheme`): 36–40 characters for short names (≤6 UTF-8 bytes, which
 * covers "Dusk", "Paper" and 2–3 character CJK names), 63 characters at the 24-byte name cap —
 * so the documented hard ceiling is ≤64, and "≤40" applies to the common case only.
 *
 * The codec owns only the six core palette colors (see lib/customTheme); derived tokens are
 * rebuilt on import the same way they are rebuilt on save.
 *
 * Schema compatibility:
 * - The color keys are pulled dynamically from `CUSTOM_THEME_COLOR_KEYS`; a compile-time +
 *   runtime assertion guards the set, so adding a color field without a codec bump fails loudly
 *   instead of silently dropping that field on the next round trip.
 * - The version is a standalone constant; decode refuses anything that is not the current version.
 */

import {
  CUSTOM_THEME_COLOR_KEYS,
  CUSTOM_THEME_MAX,
  normalizeHexColor,
  truncateThemeName,
  type CustomTheme,
  type CustomThemeColors,
} from './customTheme'

/** Current on-disk code schema version. Bump when the byte layout changes. */
export const THEME_CODEC_VERSION = 1

/** Every code begins with this two-character prefix; future/older prefixes are rejected. */
const CODE_PREFIX = `U${THEME_CODEC_VERSION}`

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

/**
 * The six palette keys the codec knows about. Kept beside the runtime assertion: if
 * `CUSTOM_THEME_COLOR_KEYS` drifts, module load throws instead of dropping a color silently.
 */
const EXPECTED_COLOR_KEYS = ['paper', 'card', 'ink', 'muted', 'line', 'accent'] as const

function assertColorKeys(): void {
  const actual = [...CUSTOM_THEME_COLOR_KEYS]
  const expected = [...EXPECTED_COLOR_KEYS]
  const sameSet =
    actual.length === expected.length && expected.every((key) => actual.includes(key))
  if (!sameSet) {
    throw new Error(
      'themeCodec: CUSTOM_THEME_COLOR_KEYS drifted; update the codec and bump THEME_CODEC_VERSION',
    )
  }
}
assertColorKeys()

export type ThemeCodecErrorKind =
  | 'empty'
  | 'unsupportedVersion'
  | 'invalidFormat'
  | 'checksum'
  | 'truncated'

/** English source strings; the UI wraps these in `t()` (zh lookup lives in i18n/zh/fix4-theme). */
export const THEME_CODEC_ERROR_MESSAGE: Record<ThemeCodecErrorKind, string> = {
  empty: 'Paste a theme code first',
  unsupportedVersion: 'This theme code is from a newer or older version; unsupported',
  invalidFormat: 'Invalid theme code: unexpected characters or wrong format',
  checksum: 'Theme code is corrupted: checksum mismatch',
  truncated: 'Theme code is incomplete: it looks truncated',
}

/** A decoded theme carries no id; the importer assigns a fresh one. */
export interface DecodedTheme {
  name: string
  dark: boolean
  colors: CustomThemeColors
}

export type ImportThemeResult =
  | { ok: true; theme: Omit<CustomTheme, 'id'> }
  | { ok: false; kind: ThemeCodecErrorKind | 'maxReached' }

/* ------------------------------------------------------------------ *
 * Base62 byte packing
 * ------------------------------------------------------------------ */

function packBytes(bytes: Uint8Array): string {
  let num = 0n
  for (const byte of bytes) num = (num << 8n) | BigInt(byte)
  if (bytes.length === 0) return ''
  const base = BigInt(BASE62.length)
  let out = ''
  while (num > 0n) {
    out = BASE62[Number(num % base)] + out
    num = num / base
  }
  return out
}

function unpackBytes(code: string): Uint8Array | null {
  let num = 0n
  const base = BigInt(BASE62.length)
  for (const ch of code) {
    const index = BASE62.indexOf(ch)
    if (index < 0) return null
    num = num * base + BigInt(index)
  }
  const bytes: number[] = []
  while (num > 0n) {
    bytes.unshift(Number(num & 0xffn))
    num = num >> 8n
  }
  return new Uint8Array(bytes)
}

function checkDigit(bytes: Uint8Array, version: number): string {
  let acc = version * 31
  for (const byte of bytes) acc = (acc * 31 + byte) % BASE62.length
  return BASE62[acc]
}

/* ------------------------------------------------------------------ *
 * Input cleaning
 * ------------------------------------------------------------------ */

/**
 * Tolerate what users actually paste: surrounding spaces, line breaks, tabs, full-width /
 * non-breaking spaces, and prose labels like `Unyra theme: XXXX`.
 *
 * Cleaning: normalize whitespace, split on non-alphanumeric separators, keep alnum tokens,
 * prefer a token carrying our version prefix; otherwise fall back to the last token (the code
 * sits after the label). Anything else is rejected as an invalid format on decode.
 */
export function cleanThemeCode(input: string): string {
  if (typeof input !== 'string') return ''
  const normalized = input.replace(/\s/g, ' ')
  const tokens = normalized.match(/[A-Za-z0-9]+/g) ?? []
  if (tokens.length === 0) return ''
  const prefixed = tokens.find((token) => token.startsWith(CODE_PREFIX))
  return prefixed ?? tokens[tokens.length - 1]!
}

/* ------------------------------------------------------------------ *
 * Encode / decode
 * ------------------------------------------------------------------ */

function hexToBytes(hex: string): [number, number, number] {
  const value = normalizeHexColor(hex, '')
  if (!value) throw new Error(`themeCodec: invalid hex color "${hex}"`)
  return [
    Number.parseInt(value.slice(1, 3), 16),
    Number.parseInt(value.slice(3, 5), 16),
    Number.parseInt(value.slice(5, 7), 16),
  ]
}

function bytesToHex(r: number, g: number, b: number): string {
  const part = (n: number): string => n.toString(16).padStart(2, '0')
  return `#${part(r)}${part(g)}${part(b)}`
}

/** The name budget carried in a code: 24 **UTF-8 bytes**, not characters (owned by lib/customTheme). */
export { THEME_NAME_MAX_BYTES, truncateThemeName } from './customTheme'

/**
 * Encode a theme. Colors are normalized to lowercase `#rrggbb`; the name is trimmed and capped
 * at `THEME_NAME_MAX_BYTES` (24 UTF-8 bytes). Throws on an invalid color.
 *
 * Length: `U` + version + body + check digit. The payload is a fixed 21 bytes (sentinel, dark
 * flag, name length, six RGB triples) plus the name, packed big-endian and written in base62
 * (5.954 bits/char), so roughly `3 + (21 + nameBytes) * 1.344` characters:
 * - name ≤ 6 bytes → 36–40 characters (the common case: "Dusk", "Paper", a 2–3 character CJK name);
 * - name at the 24-byte cap → 63 characters, which is the documented hard ceiling (≤64).
 * "≤40" therefore holds for short names only; a longer name cannot fit 40 characters without
 * either dropping colours or going lossy, since six colours at full precision already need
 * ~24 base62 characters on their own.
 */
export function encodeTheme(theme: { name: string; dark: boolean; colors: CustomThemeColors }): string {
  const name = truncateThemeName(theme.name)
  const nameBytes = new TextEncoder().encode(name)
  const colorBytes: number[] = []
  for (const key of CUSTOM_THEME_COLOR_KEYS) {
    colorBytes.push(...hexToBytes(theme.colors[key]))
  }

  const payload = new Uint8Array(2 + nameBytes.length + colorBytes.length)
  payload[0] = theme.dark ? 1 : 0
  payload[1] = nameBytes.length
  payload.set(nameBytes, 2)
  payload.set(colorBytes, 2 + nameBytes.length)

  // Sentinel byte keeps leading zero bytes (e.g. dark = 0) alive through the big-int round trip.
  const sentinel = new Uint8Array(payload.length + 1)
  sentinel[0] = 1
  sentinel.set(payload, 1)

  const body = packBytes(sentinel)
  const check = checkDigit(payload, THEME_CODEC_VERSION)
  return `${CODE_PREFIX}${body}${check}`
}

export function decodeTheme(
  raw: string,
): { ok: true; theme: DecodedTheme } | { ok: false; kind: ThemeCodecErrorKind } {
  const code = cleanThemeCode(raw)
  if (!code) return { ok: false, kind: 'empty' }
  if (!/^[A-Za-z0-9]+$/.test(code)) return { ok: false, kind: 'invalidFormat' }
  if (code.length < 3) return { ok: false, kind: 'invalidFormat' }

  if (code[0] !== 'U') return { ok: false, kind: 'invalidFormat' }
  const versionChar = code[1]
  if (!/^\d$/.test(versionChar) || Number(versionChar) !== THEME_CODEC_VERSION) {
    return { ok: false, kind: 'unsupportedVersion' }
  }

  const body = code.slice(2, -1)
  const check = code[code.length - 1]
  if (!body) return { ok: false, kind: 'truncated' }

  const sentinel = unpackBytes(body)
  if (!sentinel || sentinel.length < 2) return { ok: false, kind: 'truncated' }
  const payload = sentinel.slice(1)
  if (payload.length < 2) return { ok: false, kind: 'truncated' }

  const colorByteCount = CUSTOM_THEME_COLOR_KEYS.length * 3
  const nameLen = payload[1]
  if (payload.length < 2 + nameLen + colorByteCount) {
    return { ok: false, kind: 'truncated' }
  }

  if (checkDigit(payload, THEME_CODEC_VERSION) !== check) {
    return { ok: false, kind: 'checksum' }
  }

  const name = new TextDecoder().decode(payload.subarray(2, 2 + nameLen))
  const colors = {} as CustomThemeColors
  let offset = 2 + nameLen
  for (const key of CUSTOM_THEME_COLOR_KEYS) {
    const r = payload[offset++]
    const g = payload[offset++]
    const b = payload[offset++]
    const hex = normalizeHexColor(bytesToHex(r, g, b), '')
    if (!hex) return { ok: false, kind: 'invalidFormat' }
    colors[key] = hex
  }

  return { ok: true, theme: { name, dark: payload[0] === 1, colors } }
}

/* ------------------------------------------------------------------ *
 * Import helpers
 * ------------------------------------------------------------------ */

/**
 * Pick a name that does not collide with existing themes: `Name`, then `Name 2`, `Name 3`…
 * Empty names fall back to the untitled placeholder, matching the editor's own rule.
 */
export function uniqueThemeName(existing: CustomTheme[], name: string): string {
  const base = truncateThemeName(name) || 'Untitled theme'
  const taken = new Set(existing.map((theme) => theme.name))
  if (!taken.has(base)) return base
  let suffix = 2
  while (taken.has(`${base} ${suffix}`)) suffix++
  return `${base} ${suffix}`
}

/**
 * Decode a pasted code and resolve it against the existing theme list. On failure nothing in
 * the list is touched: the result carries the error kind and the caller leaves state alone.
 */
export function importThemeFromCode(existing: CustomTheme[], raw: string): ImportThemeResult {
  if (existing.length >= CUSTOM_THEME_MAX) return { ok: false, kind: 'maxReached' }
  const decoded = decodeTheme(raw)
  if (!decoded.ok) return { ok: false, kind: decoded.kind }
  const name = uniqueThemeName(existing, decoded.theme.name)
  return { ok: true, theme: { name, dark: decoded.theme.dark, colors: decoded.theme.colors } }
}
