/**
 * Code-block language recognition: **the word written in the Markdown fence → languageId**.
 *
 * This layer is pure data + pure functions; it knows neither TextMate nor the DOM — the payoff
 * is that it can be pinned by unit tests, while 'how these grammars are loaded' is a separate
 * concern (see GrammarRegistry).
 *
 * The table here is the **single source of truth** for 'which languages are supported':
 * - `id`: our internal languageId, also the @shikijs/langs module name;
 * - `scope`: the TextMate scopeName (like `source.js`). vscode-textmate recognizes only this,
 *   and grammars include each other by it too;
 * - `aliases`: other spellings that may appear in the fence (js / ts / py / bash ...).
 *
 * Adding a language = add a row here + add a row in GrammarRegistry's load table (missing
 * either side is caught immediately by tests/syntax.test.ts). The grammar itself comes from
 * @shikijs/langs — the VS Code ecosystem's TextMate grammars converted to ESM; **no regex needs
 * to be written by hand**.
 */

export interface LanguageDef {
  id: string
  /** TextMate scopeName; vscode-textmate recognizes this */
  scope: string
  /** Human-readable name (for the settings page / future language labels) */
  name: string
  /** Other spellings that may appear in the fence */
  aliases: string[]
}

export const LANGUAGES: LanguageDef[] = [
  { id: 'javascript', scope: 'source.js', name: 'JavaScript', aliases: ['js', 'cjs', 'mjs', 'node'] },
  { id: 'typescript', scope: 'source.ts', name: 'TypeScript', aliases: ['ts', 'cts', 'mts'] },
  { id: 'jsx', scope: 'source.js.jsx', name: 'JSX', aliases: ['javascriptreact'] },
  { id: 'tsx', scope: 'source.tsx', name: 'TSX', aliases: ['typescriptreact'] },
  { id: 'python', scope: 'source.python', name: 'Python', aliases: ['py', 'python3'] },
  { id: 'rust', scope: 'source.rust', name: 'Rust', aliases: ['rs'] },
  { id: 'go', scope: 'source.go', name: 'Go', aliases: ['golang'] },
  { id: 'java', scope: 'source.java', name: 'Java', aliases: [] },
  { id: 'c', scope: 'source.c', name: 'C', aliases: [] },
  { id: 'cpp', scope: 'source.cpp', name: 'C++', aliases: ['c++', 'cc', 'cxx', 'hpp', 'hxx'] },
  { id: 'csharp', scope: 'source.cs', name: 'C#', aliases: ['cs', 'c#'] },
  { id: 'php', scope: 'source.php', name: 'PHP', aliases: [] },
  { id: 'ruby', scope: 'source.ruby', name: 'Ruby', aliases: ['rb'] },
  { id: 'kotlin', scope: 'source.kotlin', name: 'Kotlin', aliases: ['kt', 'kts'] },
  { id: 'swift', scope: 'source.swift', name: 'Swift', aliases: [] },
  { id: 'shellscript', scope: 'source.shell', name: 'Shell', aliases: ['sh', 'bash', 'zsh', 'shell', 'console'] },
  { id: 'powershell', scope: 'source.powershell', name: 'PowerShell', aliases: ['ps1', 'ps', 'pwsh'] },
  { id: 'sql', scope: 'source.sql', name: 'SQL', aliases: [] },
  { id: 'json', scope: 'source.json', name: 'JSON', aliases: [] },
  { id: 'yaml', scope: 'source.yaml', name: 'YAML', aliases: ['yml'] },
  { id: 'toml', scope: 'source.toml', name: 'TOML', aliases: [] },
  { id: 'xml', scope: 'text.xml', name: 'XML', aliases: [] },
  { id: 'html', scope: 'text.html.basic', name: 'HTML', aliases: ['htm'] },
  { id: 'css', scope: 'source.css', name: 'CSS', aliases: [] },
  { id: 'scss', scope: 'source.css.scss', name: 'SCSS', aliases: [] },
  { id: 'less', scope: 'source.css.less', name: 'Less', aliases: [] },
  { id: 'markdown', scope: 'text.html.markdown', name: 'Markdown', aliases: ['md', 'mdown'] },
  { id: 'diff', scope: 'source.diff', name: 'Diff', aliases: ['patch'] },
  { id: 'docker', scope: 'source.dockerfile', name: 'Dockerfile', aliases: ['dockerfile'] },
  { id: 'ini', scope: 'source.ini', name: 'INI', aliases: ['properties', 'conf', 'cfg'] },
  { id: 'lua', scope: 'source.lua', name: 'Lua', aliases: [] },
  { id: 'r', scope: 'source.r', name: 'R', aliases: [] },
  { id: 'dart', scope: 'source.dart', name: 'Dart', aliases: [] },
  { id: 'vue', scope: 'text.html.vue', name: 'Vue', aliases: [] },
  { id: 'latex', scope: 'text.tex.latex', name: 'LaTeX', aliases: ['tex'] },
  { id: 'haskell', scope: 'source.haskell', name: 'Haskell', aliases: ['hs'] },
  { id: 'scala', scope: 'source.scala', name: 'Scala', aliases: [] },
  { id: 'elixir', scope: 'source.elixir', name: 'Elixir', aliases: ['ex', 'exs'] },
  { id: 'zig', scope: 'source.zig', name: 'Zig', aliases: [] },
  { id: 'graphql', scope: 'source.graphql', name: 'GraphQL', aliases: ['gql'] },
]

/** id / scopeName / alias → languageId. Lookup uses one flat table; aliases are case-insensitive */
const BY_NAME = new Map<string, string>()
for (const lang of LANGUAGES) {
  BY_NAME.set(lang.id.toLowerCase(), lang.id)
  BY_NAME.set(lang.scope.toLowerCase(), lang.id)
  for (const alias of lang.aliases) BY_NAME.set(alias.toLowerCase(), lang.id)
}

/** scopeName → languageId (used by GrammarRegistry when grammars include each other) */
const BY_SCOPE = new Map(LANGUAGES.map((l) => [l.scope.toLowerCase(), l.id]))

/**
 * Language tag in the fence → languageId. **Unrecognized resolves to null** (treated as plain
 * text).
 *
 * Why no language guessing: a wrong guess is worse than no highlight — dyeing a Python snippet
 * as JavaScript yields colors that look plausible but are all wrong. An unlabeled snippet is
 * treated as plain text; this rule is stated explicitly.
 */
export function resolveLanguageId(raw: string | null | undefined): string | null {
  if (!raw) return null
  const key = raw.trim().toLowerCase()
  if (!key) return null
  return BY_NAME.get(key) ?? null
}

/** scopeName → languageId; null when unrecognized (used when an embedded grammar looks us up) */
export function languageIdForScope(scope: string): string | null {
  return BY_SCOPE.get(scope.trim().toLowerCase()) ?? null
}

/** Human-readable language name; the original tag is returned when unrecognized */
export function languageName(languageId: string | null): string {
  if (!languageId) return 'Plain text'
  return LANGUAGES.find((l) => l.id === languageId)?.name ?? languageId
}

/** How many languages are supported (for counts on the settings page / docs) */
export const languageCount = (): number => LANGUAGES.length
