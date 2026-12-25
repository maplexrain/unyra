/**
 * Naming rules for file names / directory names.
 *
 * Originally in learn/files.ts. Moved out because more places use it: node directory, node
 * documents, and note files (one node with multiple notes, see learn/notes) all follow the
 * same rule. Pure-logic modules that only take strings, such as notes and tabs, should not
 * drag in the files ↔ store mutual-import chain just for one naming function (that would
 * read uninitialized bindings; see the circular-dependency note at the top of files.ts).
 */

/** Characters forbidden in directory names (Windows is the strictest; take it) plus control characters */
// eslint-disable-next-line no-control-regex -- control characters are exactly what this regex must catch; the match here is intentional
const ILLEGAL_IN_NAME = /[\\/:*?"<>|\u0000-\u001f]/g
/** Files / directories named after these are rejected on Windows */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
/** Directory name length cap: expressive enough, without pushing the whole path against the OS length limit */
export const MAX_SEGMENT = 48

/**
 * Title (or note name) → file name segments.
 *
 * Chinese is kept mostly as-is; trailing dots and spaces are silently eaten on Windows and
 * must be removed — otherwise the "written name" and "read-back name" do not match, and
 * every save rewrites the file.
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
 * Allocate a unique name within the same level; on collision, append a sequence number in
 * arrival order.
 *
 * used holds **lowercase names already taken** (case-insensitive: on Windows A.md and
 * a.md are the same file). On a hit, write the final name back to used, so the caller
 * need not record it again.
 */
export function allocate(title: string, used: Set<string>): string {
  const base = sanitizeSegment(title)
  let name = base
  for (let i = 2; used.has(name.toLowerCase()); i++) name = base + ' (' + i + ')'
  used.add(name.toLowerCase())
  return name
}
