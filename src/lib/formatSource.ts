/**
 * Source formatting: pick the Prettier parser by file extension.
 *
 * Only the parser/plugin the current file needs is loaded, avoiding pulling the whole
 * Prettier bundle into the main bundle. Unrecognized extensions (plain text, logs,
 * unknown) return unsupported; the caller surfaces this, and no 'guess the format' rewrite
 * is done — the worst thing in source formatting is rearranging unfamiliar text into
 * broken shape.
 */

type PrettierCore = typeof import('prettier/standalone')
type PrettierPlugin = import('prettier').Plugin

interface ParserRecipe {
  parser: string
  plugins: Array<() => Promise<PrettierPlugin>>
}

export interface FormatSourceResult {
  ok: boolean
  /** Formatted text (valid when ok is true) */
  text?: string
  /** Parser name used, for status hints */
  parser?: string
  /** Reason it's unsupported / why parsing failed */
  error?: string
}

const recipeCache = new Map<string, Promise<{ prettier: PrettierCore; recipe: ParserRecipe; plugins: PrettierPlugin[] } | null>>()

const pluginDefault = async (load: () => Promise<unknown>): Promise<PrettierPlugin> => {
  const mod = (await load()) as { default?: PrettierPlugin } | PrettierPlugin
  return ((mod as { default?: PrettierPlugin }).default ?? mod) as PrettierPlugin
}

function recipeFor(ext: string): ParserRecipe | null {
  switch (ext) {
    case '.js':
    case '.jsx':
    case '.mjs':
    case '.cjs':
    case '.json':
    case '.jsonc':
      return {
        parser: ext === '.json' || ext === '.jsonc' ? 'json' : 'babel',
        plugins: [
          () => pluginDefault(() => import('prettier/plugins/babel')),
          () => pluginDefault(() => import('prettier/plugins/estree')),
        ],
      }
    case '.ts':
    case '.tsx':
    case '.mts':
    case '.cts':
      return {
        parser: 'typescript',
        plugins: [
          () => pluginDefault(() => import('prettier/plugins/typescript')),
          () => pluginDefault(() => import('prettier/plugins/estree')),
        ],
      }
    case '.css':
    case '.scss':
    case '.less':
      return {
        parser: ext.slice(1),
        plugins: [() => pluginDefault(() => import('prettier/plugins/postcss'))],
      }
    case '.html':
    case '.htm':
    case '.svg':
      return {
        parser: 'html',
        plugins: [
          () => pluginDefault(() => import('prettier/plugins/html')),
          () => pluginDefault(() => import('prettier/plugins/babel')),
          () => pluginDefault(() => import('prettier/plugins/estree')),
        ],
      }
    case '.vue':
      return {
        parser: 'vue',
        plugins: [
          () => pluginDefault(() => import('prettier/plugins/html')),
          () => pluginDefault(() => import('prettier/plugins/babel')),
          () => pluginDefault(() => import('prettier/plugins/estree')),
        ],
      }
    case '.md':
    case '.markdown':
    case '.mdx':
      return {
        parser: ext === '.mdx' ? 'mdx' : 'markdown',
        plugins: [() => pluginDefault(() => import('prettier/plugins/markdown'))],
      }
    case '.yaml':
    case '.yml':
      return {
        parser: 'yaml',
        plugins: [() => pluginDefault(() => import('prettier/plugins/yaml'))],
      }
    default:
      return null
  }
}

function normalizeExt(ext?: string): string {
  if (!ext) return ''
  const raw = ext.trim().toLowerCase()
  const dot = raw.lastIndexOf('.')
  return dot >= 0 ? raw.slice(dot) : ''
}

/** Pick the extension from the path / tag, as a fallback for editors that don't pass ext separately */
export function extOfPath(pathOrLabel?: string): string {
  if (!pathOrLabel) return ''
  const clean = pathOrLabel.split(/[?#]/)[0].split(/[/\\]/).pop() ?? ''
  const dot = clean.lastIndexOf('.')
  return dot >= 0 ? clean.slice(dot).toLowerCase() : ''
}

export function isSourceFormattable(ext?: string): boolean {
  return !!recipeFor(normalizeExt(ext))
}

async function loadRecipe(
  ext: string,
): Promise<{ prettier: PrettierCore; recipe: ParserRecipe; plugins: PrettierPlugin[] } | null> {
  const normalized = normalizeExt(ext)
  const recipe = recipeFor(normalized)
  if (!recipe) return null
  const existing = recipeCache.get(normalized)
  if (existing) return existing
  const loading = (async () => {
    const prettier = (await import('prettier/standalone')) as PrettierCore
    const plugins = await Promise.all(recipe.plugins.map((load) => load()))
    return { prettier, recipe, plugins }
  })()
  recipeCache.set(normalized, loading)
  // Don't leave this failed promise in the cache forever when loading fails: the next format click can retry.
  void loading.catch(() => recipeCache.delete(normalized))
  return loading
}

/**
 * Format text by extension. `ext` should carry the dot (e.g. `.tsx`); when omitted it's
 * inferred from `label`. Only the text conversion happens; no file write, no editor
 * state touched.
 */
export async function formatSourceText(text: string, extOrPath?: string): Promise<FormatSourceResult> {
  const ext = normalizeExt(extOrPath) || extOfPath(extOrPath)
  if (!recipeFor(ext)) return { ok: false, error: `Formatting ${ext || 'this file type'} is not supported yet` }
  try {
    const loaded = await loadRecipe(ext)
    if (!loaded) return { ok: false, error: `Formatting ${ext || 'this file type'} is not supported yet` }
    const formatted = await loaded.prettier.format(text, {
      parser: loaded.recipe.parser,
      plugins: loaded.plugins,
      // Close to the existing hand-written repo style; no aggressive rearrangement, original line breaks preserved.
      printWidth: 120,
      tabWidth: 2,
      useTabs: false,
      semi: false,
      singleQuote: true,
      trailingComma: 'all',
      endOfLine: 'auto',
    })
    return { ok: true, text: formatted, parser: loaded.recipe.parser }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

/** Auto-format-on-save types: source code / structured files; Markdown body rearrangement would change the author's layout, so it's untouched. */
const AUTO_FORMAT_SKIP = new Set(['.md', '.markdown', '.mdx'])

/**
 * Save-hook version: format if possible, leave as-is otherwise.
 *
 * Unlike manual formatting in the editor, saving is a data-safety path: Prettier's first
 * load, syntax errors, or unsupported plugins must not block the user's save — on failure
 * nothing changes and the caller writes the original to disk.
 */
export async function formatSourceOnSave(text: string, pathOrLabel: string): Promise<string> {
  const ext = extOfPath(pathOrLabel)
  if (!ext || AUTO_FORMAT_SKIP.has(ext) || !isSourceFormattable(ext)) return text
  const result = await formatSourceText(text, ext)
  return result.ok && result.text !== undefined ? result.text : text
}
