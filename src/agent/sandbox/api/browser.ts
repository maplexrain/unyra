/**
 * What this file owns: api assembly for the built-in browser (browser.*, see
 * learn/web/browserOps) — the agent's own background session lifecycle
 * (open/tabs/activate/close, does not occupy a document tab), page read/write
 * (index/text/inspect/query), interaction (click/fill/type/press/scroll/waitFor), screenshots
 * and image conversion (screenshot/toImage/elementImage/elementScreenshot), and persistence
 * (toMarkdown/eval's saveTo). The parsing rules for the first argument's tabId/sessionId and
 * the target (parseTabAndRest / targetOf) are the key conventions here.
 */
import { asRecord, asText } from '../refs'
import { userAbsPath } from '../../../lib/storage'
import { resolveAliasUserRel } from '../../../learn/pathAliases'
import { getNativeFiles } from './native'
import { wrapApi } from '../wrap'
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions, BrowserTarget, BrowserEvalOpts, BrowserToMarkdownOpts } from '../types'

/** Agent browser tab domain: browser.* */
export function installBrowserModule(ctx: ApiModuleContext): void {
  const browser = ctx.service<NonNullable<SandboxOptions['browser']>>('browser')
  const paths = ctx.service<NonNullable<SandboxOptions['paths']>>('paths')
  const { api, log } = ctx
  // Agent browser tabs (browser.*, see learn/web/browserOps): lifecycle and basic read/write for tabs in this agent's scope
  if (browser) {
    const isTabIdStr = (v: unknown): v is string =>
      typeof v === 'string' && (v.startsWith('w:') || v.startsWith('tab-') || v.includes(':'))

    const parseTabAndRest = (args: unknown[]): { tabId: string | undefined; rest: unknown[] } => {
      if (args.length === 0) return { tabId: undefined, rest: [] }
      const first = args[0]
      // Explicitly pass null or undefined as the placeholder, consuming the first argument
      if (first === undefined || first === null) {
        return { tabId: undefined, rest: args.slice(1) }
      }
      // Explicitly pass a tabId string (e.g. 'w:abc', 'tab-1')
      if (isTabIdStr(first)) {
        return { tabId: first.trim(), rest: args.slice(1) }
      }
      // The first argument is a plain target or other parameter
      return { tabId: undefined, rest: args }
    }

    const targetOf = (v: unknown): number | string => {
      if (typeof v === 'number' && Number.isFinite(v)) return v
      if (typeof v === 'string') {
        const trimmed = v.trim()
        const asNum = Number(trimmed)
        if (!isNaN(asNum) && trimmed !== '') return asNum
        return trimmed
      }
      const rec = asRecord(v)
      if (typeof rec.target === 'number' || typeof rec.target === 'string') return targetOf(rec.target)
      if (typeof rec.id === 'number' || typeof rec.id === 'string') return targetOf(rec.id)
      if (typeof rec.ref === 'number' || typeof rec.ref === 'string') return targetOf(rec.ref)
      throw new Error('target must be a numeric node index (e.g. 12) or a CSS selector string')
    }

    wrapApi(api, 'browser.open', (args) => browser.open(asText(args[0]).trim()), log)
    wrapApi(api, 'browser.tabs', () => browser.tabs(), log)
    wrapApi(api, 'browser.activate', (args) => browser.activate(asText(args[0]).trim()), log)
    wrapApi(api, 'browser.close', (args) => browser.close(Array.isArray(args[0]) ? (args[0].map((v) => asText(v).trim()) as string[]) : asText(args[0]).trim()), log)

    // Hand the page to the person for a step only they can do (login / captcha / payment).
    wrapApi(api, 'browser.handoff', (args) => {
      let rec: Record<string, unknown> = {}
      if (args[0] && typeof args[0] === 'object' && !Array.isArray(args[0])) rec = args[0] as Record<string, unknown>
      else rec = { title: asText(args[0]), description: asText(args[1]) }
      return browser.handoff({
        ...(typeof rec.tabId === 'string' && rec.tabId.trim() ? { tabId: rec.tabId.trim() } : {}),
        title: asText(rec.title),
        description: asText(rec.description ?? rec.detail ?? rec.text),
      })
    }, log)

    wrapApi(api, 'browser.index', (args) => {
      const first = args[0]
      if (first && typeof first === 'object' && !Array.isArray(first)) {
        const rec = first as Record<string, unknown>
        const tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        return browser.index(tabId, rec)
      }
      const { tabId, rest } = parseTabAndRest(args)
      return browser.index(tabId, asRecord(rest[0]))
    }, log)

    wrapApi(api, 'browser.text', (args) => {
      const first = args[0]
      if (first && typeof first === 'object' && ('target' in first || 'id' in first)) {
        const rec = first as Record<string, unknown>
        const tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        return browser.text(tabId, targetOf(rec.target ?? rec.id), rec)
      }
      const { tabId, rest } = parseTabAndRest(args)
      return browser.text(tabId, targetOf(rest[0]), asRecord(rest[1]))
    }, log)

    wrapApi(api, 'browser.inspect', (args) => {
      const first = args[0]
      if (first && typeof first === 'object' && ('target' in first || 'id' in first)) {
        const rec = first as Record<string, unknown>
        const tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        return browser.inspect(tabId, targetOf(rec.target ?? rec.id), rec)
      }
      const { tabId, rest } = parseTabAndRest(args)
      return browser.inspect(tabId, targetOf(rest[0]), asRecord(rest[1]))
    }, log)

    wrapApi(api, 'browser.click', (args) => {
      const first = args[0]
      if (first && typeof first === 'object' && ('target' in first || 'id' in first)) {
        const rec = first as Record<string, unknown>
        const tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        return browser.click(tabId, targetOf(rec.target ?? rec.id), rec)
      }
      const { tabId, rest } = parseTabAndRest(args)
      return browser.click(tabId, targetOf(rest[0]), asRecord(rest[1]))
    }, log)

    wrapApi(api, 'browser.fill', (args) => {
      const first = args[0]
      if (first && typeof first === 'object' && ('target' in first || 'id' in first) && ('text' in first || 'value' in first)) {
        const rec = first as Record<string, unknown>
        const tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        const text = asText(rec.text ?? rec.value)
        return browser.fill(tabId, targetOf(rec.target ?? rec.id), text, rec)
      }
      const { tabId, rest } = parseTabAndRest(args)
      return browser.fill(tabId, targetOf(rest[0]), asText(rest[1]), asRecord(rest[2]))
    }, log)

    wrapApi(api, 'browser.type', (args) => {
      const first = args[0]
      if (first && typeof first === 'object' && ('target' in first || 'id' in first) && ('text' in first || 'value' in first)) {
        const rec = first as Record<string, unknown>
        const tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        const text = asText(rec.text ?? rec.value)
        return browser.type(tabId, targetOf(rec.target ?? rec.id), text, rec)
      }
      const { tabId, rest } = parseTabAndRest(args)
      return browser.type(tabId, targetOf(rest[0]), asText(rest[1]), asRecord(rest[2]))
    }, log)

    wrapApi(api, 'browser.press', (args) => {
      const first = args[0]
      if (first && typeof first === 'object' && 'key' in first) {
        const rec = first as Record<string, unknown>
        const tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        const key = asText(rec.key).trim()
        const target = (rec.target !== undefined || rec.id !== undefined) ? targetOf(rec.target ?? rec.id) : undefined
        return browser.press(tabId, key, target)
      }
      const { tabId, rest } = parseTabAndRest(args)
      const key = asText(rest[0]).trim()
      const target = rest[1] !== undefined ? targetOf(rest[1]) : undefined
      return browser.press(tabId, key, target)
    }, log)

    wrapApi(api, 'browser.scroll', (args) => {
      const first = args[0]
      if (first && typeof first === 'object' && !Array.isArray(first)) {
        const rec = first as Record<string, unknown>
        const tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        return browser.scroll(tabId, rec)
      }
      const { tabId, rest } = parseTabAndRest(args)
      return browser.scroll(tabId, asRecord(rest[0]))
    }, log)

    wrapApi(api, 'browser.query', (args) => {
      const first = args[0]
      if (first && typeof first === 'object' && 'selector' in first) {
        const rec = first as Record<string, unknown>
        const tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        return browser.query(tabId, asText(rec.selector).trim(), rec)
      }
      const { tabId, rest } = parseTabAndRest(args)
      return browser.query(tabId, asText(rest[0]).trim(), asRecord(rest[1]))
    }, log)

    wrapApi(api, 'browser.waitFor', (args) => {
      const first = args[0]
      if (first && typeof first === 'object' && ('target' in first || 'text' in first)) {
        const rec = first as Record<string, unknown>
        const tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        return browser.waitFor(tabId, asText(rec.target ?? rec.text).trim(), rec)
      }
      const { tabId, rest } = parseTabAndRest(args)
      return browser.waitFor(tabId, asText(rest[0]).trim(), asRecord(rest[1]))
    }, log)

    wrapApi(api, 'browser.screenshot', (args) => {
      const first = args[0]
      if (first && typeof first === 'object' && !Array.isArray(first)) {
        const rec = first as Record<string, unknown>
        const tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        return browser.screenshot(tabId, rec)
      }
      const { tabId, rest } = parseTabAndRest(args)
      return browser.screenshot(tabId, asRecord(rest[0]))
    }, log)

    wrapApi(api, 'browser.toImage', (args) => {
      const first = args[0]
      if (first && typeof first === 'object' && ('target' in first || 'selector' in first)) {
        const rec = first as Record<string, unknown>
        const tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        const target = (rec.target ?? rec.selector) as BrowserTarget
        return browser.toImage(tabId, target, rec)
      }
      const { tabId, rest } = parseTabAndRest(args)
      const target = (typeof rest[0] === 'number' ? rest[0] : asText(rest[0]).trim()) as BrowserTarget
      return browser.toImage(tabId, target, asRecord(rest[1]))
    }, log)

    wrapApi(api, 'browser.elementImage', (args) => {
      const b = (api as any).browser
      return b.toImage(...args)
    }, log)

    wrapApi(api, 'browser.elementScreenshot', (args) => {
      const b = (api as any).browser
      return b.toImage(...args)
    }, log)

    wrapApi(api, 'browser.toMarkdown', async (args) => {
      let tabId: string | undefined
      let target: BrowserTarget | undefined
      let optsObj: BrowserToMarkdownOpts = {}

      const first = args[0]
      if (first && typeof first === 'object' && ('target' in first || 'saveTo' in first)) {
        const rec = first as Record<string, unknown>
        tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        if (rec.target !== undefined) target = targetOf(rec.target)
        if (typeof rec.saveTo === 'string') optsObj.saveTo = rec.saveTo.trim()
        if (typeof rec.maxChars === 'number') optsObj.maxChars = rec.maxChars
      } else {
        const { tabId: parsedTabId, rest } = parseTabAndRest(args)
        tabId = parsedTabId
        if (rest[0] !== undefined) {
          if (typeof rest[0] === 'object' && rest[0] !== null && ('saveTo' in rest[0] || 'maxChars' in rest[0])) {
            const rec = rest[0] as Record<string, unknown>
            if (typeof rec.saveTo === 'string') optsObj.saveTo = rec.saveTo.trim()
            if (typeof rec.maxChars === 'number') optsObj.maxChars = rec.maxChars
          } else {
            target = targetOf(rest[0])
            const optArg = rest[1]
            if (optArg && typeof optArg === 'object') {
              const rec = optArg as Record<string, unknown>
              if (typeof rec.saveTo === 'string') optsObj.saveTo = rec.saveTo.trim()
              if (typeof rec.maxChars === 'number') optsObj.maxChars = rec.maxChars
            }
          }
        }
      }

      const res = await browser.toMarkdown(tabId, target, optsObj)
      if (!res.ok || !optsObj.saveTo) {
        return res
      }

      const rawText = res.markdown || ''
      const saveRes = await saveToDisk(optsObj.saveTo, rawText, paths)

      if (saveRes && saveRes.error) {
        return { ok: false, error: 'Failed to save to disk: ' + saveRes.error }
      }

      const lines = rawText.split(/\r?\n/).length
      return {
        ok: true,
        saved: true,
        path: saveRes?.path ?? optsObj.saveTo,
        chars: rawText.length,
        lines,
        diagnostics: res.diagnostics,
        note: `DOM element successfully converted to Markdown and saved to "${saveRes?.path ?? optsObj.saveTo}" (${rawText.length} chars, ${lines} lines) to avoid context bloat. Use api.files.grep to search, or cite the original text as quote in documents.`,
      }
    }, log)

    wrapApi(api, 'browser.eval', async (args) => {
      let tabId: string | undefined
      let evalCode = ''
      let evalOpts: BrowserEvalOpts | undefined

      const first = args[0]
      if (first && typeof first === 'object' && 'code' in first) {
        const rec = first as Record<string, unknown>
        tabId = typeof rec.tabId === 'string' ? rec.tabId : undefined
        evalCode = asText(rec.code)
        if (typeof rec.saveTo === 'string' && rec.saveTo.trim()) {
          evalOpts = { saveTo: rec.saveTo.trim() }
        }
      } else {
        const { tabId: parsedTabId, rest } = parseTabAndRest(args)
        tabId = parsedTabId
        evalCode = asText(rest[0])
        const optArg = rest[1]
        if (optArg && typeof optArg === 'object' && 'saveTo' in optArg) {
          const rec = optArg as Record<string, unknown>
          if (typeof rec.saveTo === 'string' && rec.saveTo.trim()) {
            evalOpts = { saveTo: rec.saveTo.trim() }
          }
        }
      }

      const res = await browser.eval(tabId, evalCode, evalOpts)
      if (!res.ok || !evalOpts?.saveTo) {
        return res
      }

      const rawText = typeof res.result === 'string' ? res.result : JSON.stringify(res.result, null, 2)
      const saveRes = await saveToDisk(evalOpts.saveTo, rawText, paths)

      if (saveRes && saveRes.error) {
        return { ok: false, error: 'Failed to save to disk: ' + saveRes.error }
      }

      const lines = rawText.split(/\r?\n/).length
      return {
        ok: true,
        saved: true,
        path: saveRes?.path ?? evalOpts.saveTo,
        chars: rawText.length,
        lines,
        note: `Result successfully written to file "${saveRes?.path ?? evalOpts.saveTo}" (${rawText.length} chars, ${lines} lines) to avoid context bloat. Use api.files.grep to locate line numbers, or cite in documents.`,
      }
    }, log)
  }
}

/**
 * browser's saveTo persistence: goes through the **real filesystem** (same bridge as
 * files.write), no longer via the workspace directory tree.
 * - Absolute paths (drive letter / leading slash) are written verbatim; other relative paths
 *   are resolved under the current user directory per the file api conventions
 * - Parent directories are created recursively; overwrite is always allowed (file read/write
 *   was fully opened up by the user on 2026-12-02)
 * - Returns { path, error }: keeps the caller's existing criterion (check error first, then
 *   read path)
 */
async function saveToDisk(
  raw: string,
  content: string,
  paths?: NonNullable<SandboxOptions['paths']>,
): Promise<{ path?: string; error?: string }> {
  const nf = getNativeFiles()
  if (!nf) return { error: 'No native file channel available; saveTo cannot write to disk' }
  const trimmed = raw.trim().replace(/\\/g, '/')
  if (!trimmed) return { error: 'saveTo needs a file path' }
  let abs: string
  if (/^[A-Za-z]:\//.test(trimmed) || trimmed.startsWith('/')) {
    abs = trimmed
  } else if (trimmed.startsWith('@')) {
    const pathsCtx = paths?.()
    const rel = resolveAliasUserRel(trimmed, { goalId: pathsCtx?.goalId ?? null })
    if (!rel) return { error: `Cannot resolve path alias: ${trimmed}; use @files/… with an active goal` }
    abs = (userAbsPath(rel) ?? rel).replace(/\\/g, '/')
  } else {
    abs = (userAbsPath(trimmed) ?? trimmed).replace(/\\/g, '/')
  }
  try {
    const slash = abs.lastIndexOf('/')
    if (slash > 0) await nf.mkdir(abs.slice(0, slash))
    const res = await nf.write(abs, content)
    if (!res?.ok) return { error: String(res?.error ?? 'Write failed') }
    return { path: String(res.path ?? abs) }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

/** Compatibility wrapper for existing callers/tests. */
export function installBrowser(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  installBrowserModule(legacyApiModuleContext(api, opts, log))
}