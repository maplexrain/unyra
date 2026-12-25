/**
 * **On-demand loading and caching** of TextMate grammars (vscode-textmate + vscode-oniguruma).
 *
 * This is the only place in the whole highlighter that touches IO; three things live here:
 * 1. **Engine**: vscode-oniguruma's wasm (~500 KB) + vscode-textmate's Registry. The wasm is
 *    fetched only on the **first real highlight**; a document with no code blocks costs nothing.
 * 2. **On-demand loading**: language → dynamic import of that grammar. Each of the 40 languages
 *    is its own chunk; only what is used is downloaded, and a repeat hit for the same language
 *    goes straight to cache (Map<languageId, Promise<IGrammar>>).
 * 3. **Dependency resolution**: one grammar often includes others (CSS/JS embedded in HTML, TeX
 *    embedded in LaTeX). These 'incidental' grammars are pulled in together by the
 *    @shikijs/langs modules, and we register them all by scopeName, so when vscode-textmate comes
 *    back asking for `source.css` it can be handed over directly — no hand-written dependency
 *    table needed.
 *
 * Relation to the upper layer: SyntaxHighlighter depends only on the GrammarRegistry interface
 * below (one load method), so tests can plug in a fake engine and run the whole chain in node
 * without touching the wasm.
 */
import * as oniguruma from 'vscode-oniguruma'
import * as vsctm from 'vscode-textmate'
import type { IRawGrammar } from 'vscode-textmate'
import onigWasmUrl from 'vscode-oniguruma/release/onig.wasm?url'
import { LANGUAGES, languageIdForScope } from './LanguageAliases'

/**
 * Raw definition of one grammar. We only care about scopeName (the rest is handed to
 * vscode-textmate as-is), so only that is declared here — the LanguageRegistration structure from
 * @shikijs/langs is much larger.
 */
export interface RawGrammarLike {
  name?: string
  scopeName: string
}

/** Grammar module: the default export is **one array** — the main grammar plus the grammars it depends on */
export interface GrammarModule {
  default: RawGrammarLike[]
}

/**
 * Loader function mapping language → grammar module.
 *
 * Written as a static `import('@shikijs/langs/xxx')` (not a concatenated string): the bundler
 * then splits each language into its own chunk, downloaded only when used. The grammar itself
 * comes from @shikijs/langs — the same TextMate grammars from the VS Code ecosystem; **not a
 * single highlight regex is written here**.
 */
export const GRAMMAR_LOADERS: Record<string, () => Promise<GrammarModule>> = {
  javascript: () => import('@shikijs/langs/javascript'),
  typescript: () => import('@shikijs/langs/typescript'),
  jsx: () => import('@shikijs/langs/jsx'),
  tsx: () => import('@shikijs/langs/tsx'),
  python: () => import('@shikijs/langs/python'),
  rust: () => import('@shikijs/langs/rust'),
  go: () => import('@shikijs/langs/go'),
  java: () => import('@shikijs/langs/java'),
  c: () => import('@shikijs/langs/c'),
  cpp: () => import('@shikijs/langs/cpp'),
  csharp: () => import('@shikijs/langs/csharp'),
  php: () => import('@shikijs/langs/php'),
  ruby: () => import('@shikijs/langs/ruby'),
  kotlin: () => import('@shikijs/langs/kotlin'),
  swift: () => import('@shikijs/langs/swift'),
  shellscript: () => import('@shikijs/langs/shellscript'),
  powershell: () => import('@shikijs/langs/powershell'),
  sql: () => import('@shikijs/langs/sql'),
  json: () => import('@shikijs/langs/json'),
  yaml: () => import('@shikijs/langs/yaml'),
  toml: () => import('@shikijs/langs/toml'),
  xml: () => import('@shikijs/langs/xml'),
  html: () => import('@shikijs/langs/html'),
  css: () => import('@shikijs/langs/css'),
  scss: () => import('@shikijs/langs/scss'),
  less: () => import('@shikijs/langs/less'),
  markdown: () => import('@shikijs/langs/markdown'),
  diff: () => import('@shikijs/langs/diff'),
  docker: () => import('@shikijs/langs/docker'),
  ini: () => import('@shikijs/langs/ini'),
  lua: () => import('@shikijs/langs/lua'),
  r: () => import('@shikijs/langs/r'),
  dart: () => import('@shikijs/langs/dart'),
  vue: () => import('@shikijs/langs/vue'),
  latex: () => import('@shikijs/langs/latex'),
  haskell: () => import('@shikijs/langs/haskell'),
  scala: () => import('@shikijs/langs/scala'),
  elixir: () => import('@shikijs/langs/elixir'),
  zig: () => import('@shikijs/langs/zig'),
  graphql: () => import('@shikijs/langs/graphql'),
}

/** Minimal host-side shape of vscode-textmate's IToken (offset within the line, not a global offset) */
export interface RawToken {
  startIndex: number
  endIndex: number
  scopes: string[]
}

/** A grammar that can be fed line by line. vscode-textmate's IGrammar has exactly this shape */
export interface GrammarLike {
  tokenizeLine(line: string, prev: unknown, timeLimit?: number): { tokens: RawToken[]; ruleStack: unknown }
}

/** Grammar registry: the upper layer needs only this one method */
export interface GrammarRegistry {
  load(languageId: string): Promise<GrammarLike | null>
}

/* ---------- Engine (oniguruma wasm + textmate registry) ---------- */

let onigLibPromise: Promise<vsctm.IOnigLib> | null = null

/**
 * Fetch the oniguruma wasm and initialize it.
 *
 * The address is resolved relative to the **page** (same treatment as
 * lib/voice/whisper/runtime.ts): after bundling assets live under assets/, and both the dev and
 * file:// cases are covered by document.baseURI. Failures are not cached (onigLibPromise is set
 * back to null) and retried next time — during development a dependency re-prepackage can make
 * the old address briefly invalid; caching a failure would leave it unable to start again.
 */
function loadOniguruma(): Promise<vsctm.IOnigLib> {
  if (!onigLibPromise) {
    if (typeof process !== 'undefined' && process.env?.VITEST) {
      // Vitest test environment: do not fetch the wasm over the network; return an empty scanner to avoid an uncaught fetch rejection in HappyDOM
      onigLibPromise = Promise.resolve({
        createOnigScanner: () => ({
          findNextMatchSync: () => null,
          dispose: () => {},
        } as unknown as vsctm.OnigScanner),
        createOnigString: (s: string) => ({
          content: s,
          dispose: () => {},
        } as unknown as vsctm.OnigString),
      })
      return onigLibPromise
    }

    onigLibPromise = (async () => {
      const url = typeof document === 'undefined' ? onigWasmUrl : new URL(onigWasmUrl, document.baseURI).href
      const res = await fetch(url)
      if (!res.ok) throw new Error(`Could not fetch the oniguruma WASM (HTTP ${res.status})`)
      await oniguruma.loadWASM(await res.arrayBuffer())
      return {
        createOnigScanner: (patterns: string[]) => new oniguruma.OnigScanner(patterns),
        createOnigString: (s: string) => new oniguruma.OnigString(s),
      }
    })().catch((err: unknown) => {
      onigLibPromise = null
      throw err
    })
  }
  return onigLibPromise
}

/**
 * Build a TextMate grammar registry.
 *
 * Caching has two layers, each covering a segment:
 * - `rawByScope`: the grammar **source**, stored by scopeName. Dependencies brought out by one
 *   module go here too, so embedded grammars (CSS/JS in HTML) do not need a separate load plan;
 * - `pending`: `languageId → Promise<IGrammar>`. If two code blocks ask for the same language
 *   at once, it loads only once (this is the 'load javascript on first appearance, reuse the
 *   cache afterward' behavior).
 */
export function createTextMateRegistry(): GrammarRegistry {
  const rawByScope = new Map<string, RawGrammarLike>()
  const pending = new Map<string, Promise<GrammarLike | null>>()

  const loadRaw = async (languageId: string): Promise<void> => {
    const load = GRAMMAR_LOADERS[languageId]
    if (!load) return
    const mod = await load()
    for (const grammar of mod.default) rawByScope.set(grammar.scopeName, grammar)
  }

  const registry = new vsctm.Registry({
    onigLib: loadOniguruma(),
    loadGrammar: async (scopeName: string): Promise<IRawGrammar | null> => {
      const known = rawByScope.get(scopeName)
      if (known) return known as unknown as IRawGrammar
      const languageId = languageIdForScope(scopeName)
      if (!languageId) return null
      await loadRaw(languageId)
      const found = rawByScope.get(scopeName)
      return found ? (found as unknown as IRawGrammar) : null
    },
  })

  const load = (languageId: string): Promise<GrammarLike | null> => {
    const cached = pending.get(languageId)
    if (cached) return cached
    const def = LANGUAGES.find((l) => l.id === languageId)
    if (!def) return Promise.resolve(null)
    const task = (async () => {
      // Load the module ourselves first (avoid relying only on the loadGrammar callback path; the order is more straightforward)
      await loadRaw(languageId)
      const grammar = await registry.loadGrammar(def.scope)
      return (grammar as unknown as GrammarLike) ?? null
    })().catch((err: unknown) => {
      // Do not keep a cache entry on failure: it may be a brief invalidation from a dev-time dependency re-prepackage; retry next time
      pending.delete(languageId)
      console.warn(`[syntax] Failed to load grammar for ${languageId}`, err)
      return null
    })
    pending.set(languageId, task)
    return task
  }

  return { load }
}

let shared: GrammarRegistry | null = null

/** The one shared across the whole app (grammars and their tokenize state are both expensive; do not build one per code block) */
export function defaultGrammarRegistry(): GrammarRegistry {
  if (!shared) shared = createTextMateRegistry()
  return shared
}
