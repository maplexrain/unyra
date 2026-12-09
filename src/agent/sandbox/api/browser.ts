/**
 * 这个文件负责什么：内置浏览器的 api 装配（browser.*，见 learn/web/browserOps）——
 * 智能体自己的后台会话生命周期（open/tabs/activate/close，不占文档页签）、页面读写
 * （index/text/inspect/query）、交互（click/fill/type/press/scroll/waitFor）、截图与转图
 * （screenshot/toImage/elementImage/elementScreenshot）、落盘（toMarkdown/eval 的 saveTo）。
 * 第一参的 tabId/sessionId 与目标的解析规则（parseTabAndRest / targetOf）是这里的关键口径。
 */
import { asRecord, asText } from '../refs'
import { userAbsPath } from '../../../lib/storage'
import { resolveAliasUserRel } from '../../../learn/pathAliases'
import { getNativeFiles } from './native'
import { wrapApi } from '../wrap'
import type { SandboxCall, SandboxOptions, BrowserTarget, BrowserEvalOpts, BrowserToMarkdownOpts } from '../types'

/** 智能体浏览器页签域：browser.* */
export function installBrowser(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  // 智能体浏览器页签（browser.*，见 learn/web/browserOps）：本 agent 作用域页签的生命周期与基础读写
  if (opts.browser) {
    const browser = opts.browser
    const isTabIdStr = (v: unknown): v is string =>
      typeof v === 'string' && (v.startsWith('w:') || v.startsWith('tab-') || v.includes(':'))

    const parseTabAndRest = (args: unknown[]): { tabId: string | undefined; rest: unknown[] } => {
      if (args.length === 0) return { tabId: undefined, rest: [] }
      const first = args[0]
      // 显式给 null 或 undefined 作为占位符，消费掉第一参
      if (first === undefined || first === null) {
        return { tabId: undefined, rest: args.slice(1) }
      }
      // 显式给 tabId 字符串（如 'w:abc', 'tab-1'）
      if (isTabIdStr(first)) {
        return { tabId: first.trim(), rest: args.slice(1) }
      }
      // 第一参就是普通目标或其它参数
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
      throw new Error('目标需要给出节点编号数字（如 12）或 CSS 选择器字符串')
    }

    wrapApi(api, 'browser.open', (args) => browser.open(asText(args[0]).trim()), log)
    wrapApi(api, 'browser.tabs', () => browser.tabs(), log)
    wrapApi(api, 'browser.activate', (args) => browser.activate(asText(args[0]).trim()), log)
    wrapApi(api, 'browser.close', (args) => browser.close(Array.isArray(args[0]) ? (args[0].map((v) => asText(v).trim()) as string[]) : asText(args[0]).trim()), log)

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
      const saveRes = await saveToDisk(optsObj.saveTo, rawText, opts)

      if (saveRes && saveRes.error) {
        return { ok: false, error: '落盘保存失败：' + saveRes.error }
      }

      const lines = rawText.split(/\r?\n/).length
      return {
        ok: true,
        saved: true,
        path: saveRes?.path ?? optsObj.saveTo,
        chars: rawText.length,
        lines,
        diagnostics: res.diagnostics,
        note: `DOM 元素已成功转换为 Markdown 并落盘至文件「${saveRes?.path ?? optsObj.saveTo}」（共 ${rawText.length} 字符，${lines} 行），避免占用上下文。可使用 api.files.grep 检索或在文档中以 quote 原文引用。`,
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
      const saveRes = await saveToDisk(evalOpts.saveTo, rawText, opts)

      if (saveRes && saveRes.error) {
        return { ok: false, error: '落盘保存失败：' + saveRes.error }
      }

      const lines = rawText.split(/\r?\n/).length
      return {
        ok: true,
        saved: true,
        path: saveRes?.path ?? evalOpts.saveTo,
        chars: rawText.length,
        lines,
        note: `执行结果已成功写入工作区文件「${saveRes?.path ?? evalOpts.saveTo}」（共 ${rawText.length} 字符，${lines} 行），避免占用上下文。可用 api.files.grep 定向检索行号，或在文档中以引用使用。`,
      }
    }, log)
  }
}

/**
 * browser 的 saveTo 落盘：走**真实文件系统**（与 files.write 同一条桥），不再经 workspace 目录树。
 * - 绝对路径（盘符 / 开头斜杠）原样写；其余相对路径按文件 api 的口径解析到当前用户目录下
 * - 父目录不存在就递归建好，Overwrite 一律允许（用户 2026-12-02 已彻底放开文件读写）
 * - 返回 { path, error }：沿用调用方的既有判据（先看 error 再读 path）
 */
async function saveToDisk(raw: string, content: string, opts: SandboxOptions): Promise<{ path?: string; error?: string }> {
  const nf = getNativeFiles()
  if (!nf) return { error: '当前没有原生文件通道，saveTo 无处落盘' }
  const trimmed = raw.trim().replace(/\\/g, '/')
  if (!trimmed) return { error: 'saveTo 需要一个文件路径' }
  let abs: string
  if (/^[A-Za-z]:\//.test(trimmed) || trimmed.startsWith('/')) {
    abs = trimmed
  } else if (trimmed.startsWith('@')) {
    const paths = opts.paths?.()
    const rel = resolveAliasUserRel(trimmed, { goalId: paths?.goalId ?? null, nodeId: paths?.nodeId ?? null })
    if (!rel) return { error: `路径别名解析不出：${trimmed}（@workspace 需要当前节点）` }
    abs = (userAbsPath(rel) ?? rel).replace(/\\/g, '/')
  } else {
    abs = (userAbsPath(trimmed) ?? trimmed).replace(/\\/g, '/')
  }
  try {
    const slash = abs.lastIndexOf('/')
    if (slash > 0) await nf.mkdir(abs.slice(0, slash))
    const res = await nf.write(abs, content)
    if (!res?.ok) return { error: String(res?.error ?? '写入失败') }
    return { path: String(res.path ?? abs) }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}