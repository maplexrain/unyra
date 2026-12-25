/**
 * Naming rules for filenames / directory names.
 *
 * Private copy of the migration layer: only for the _legacy offline migration scripts,
 * not shared with the src/learn runtime modules. Historical note: it used to live in
 * learn/files.ts, because node directories, node documents, and note files (one node,
 * multiple notes, see learn/notes) all need names under one set of rules. Pure logic
 * modules that only deal with strings, like notes and tabs, shouldn't pull in the
 * files ↔ store mutual-import chain just for one naming function (that would read
 * uninitialized bindings; see the circular-dependency note at the top of files.ts).
 */

/** Characters forbidden in directory names (Windows is the strictest, so take its set) + control characters */
// eslint-disable-next-line no-control-regex -- control characters are exactly what we block, so matching them here is intentional
const ILLEGAL_IN_NAME = /[\\/:*?"<>|\u0000-\u001f]/g
/** File/directory names rejected on Windows when using these names */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
/** Directory name length cap: enough to express meaning, without pushing the whole path to the system length limit */
export const MAX_SEGMENT = 48

/**
 * Title (or note name) → filename segments.
 *
 * Chinese is kept essentially as-is; trailing dots and spaces are silently eaten on
 * Windows and must be stripped — otherwise the 'written name' and the 'read-back name'
 * don't match, and every save rewrites it again.
 */
export function sanitizeSegment(title: string): string {
  let s = (title || '').trim()
  s = s.replace(ILLEGAL_IN_NAME, '_').replace(/\s+/g, ' ').trim()
  s = s.replace(/[. ]+$/, '')
  if (s.length > MAX_SEGMENT) s = s.slice(0, MAX_SEGMENT).replace(/[. ]+$/, '')
  if (!s) s = 'Untitled'
  if (WINDOWS_RESERVED.test(s)) s = '_' + s
  return s
}

/**
 * Allocate a non-duplicate name within the same level; on collision, append a sequence
 * number in order of appearance.
 *
 * `used` holds the lowercase names already taken (case-insensitive: on Windows A.md and
 * a.md are the same file). On a hit the final name is written back to used, so the
 * caller needn't track it again.
 */
export function allocate(title: string, used: Set<string>): string {
  const base = sanitizeSegment(title)
  let name = base
  for (let i = 2; used.has(name.toLowerCase()); i++) name = base + ' (' + i + ')'
  used.add(name.toLowerCase())
  return name
}

