/**
 * Probe group: CSP, proxy allowlist, shortcuts, theme variables (sections 7, 10 of the original file
 * plus the shortcut / themeTokens sections).
 *
 * This group only uses ok(): it checks constants and pure functions (LOCAL_FILE_CSP / proxy-core /
 * keyCombo / theme.css).
 */
import { LOCAL_FILE_CSP } from '../../electron/csp'
import { forwardTarget, originSet, parseOrigin, toProxyUrl } from '../../electron/proxy-core'
// Import only the pure-function file: it has no React dependency, so the Node probe can run
import { SHORTCUT_DEFS } from '../../src/lib/shortcuts'
import {
  canonicalCombo,
  comboLabel,
  formatCombo,
  keyLabel,
  normalizeKeyName,
  parseCombo,
  type KeyCombo,
} from '../../src/lib/keyCombo'
import { THEME_VAR_NAMES } from '../../src/lib/themeTokens'
import themeCss from '../../src/styles/theme.css?raw'
import { ok } from './harness'

/* ---------- 7. The packaged build's CSP must allow the sandbox ---------- */

/**
 * This one pins a real incident: in the release build every execute tool failed, and the model got
 * 'Evaluating a string as JavaScript violates the following Content Security Policy directive
 * because 'unsafe-eval' is not an allowed source of script' — unrelated to whether the code was
 * written correctly. It didn't fail loudly in the UI; it only blew up on the user's first message,
 * when the model called execute for the first time.
 *
 * Root cause: the CSP injected into the file:// page had no 'unsafe-eval' in script-src and no blob:
 * Worker allowance, while the host-side compileBody, the sandbox's new Function, and the blob Worker
 * hosting the sandbox all need both. Measured (after packaging, connected to the DevTools protocol
 * with the probe injected as the page's own inline script): two worker-src violation events,
 * blockedURI blob and data respectively.
 */
export function cspTests() {
  ok(/script-src[^;]*'unsafe-eval'/.test(LOCAL_FILE_CSP), 'CSP 放行 unsafe-eval（compileBody 与沙箱都要 new Function）', LOCAL_FILE_CSP)
  ok(/worker-src[^;]*blob:/.test(LOCAL_FILE_CSP), 'CSP 放行 blob: Worker（沙箱就跑在 blob worker 里）', LOCAL_FILE_CSP)
  // Remote images and videos/audio in the document are passive media (no script execution); local images bypass CSP — lib/docImages reads bytes and attaches a data URL
  ok(/img-src[^;]*https:/.test(LOCAL_FILE_CSP), 'img-src 放行远程图片', LOCAL_FILE_CSP)
  ok(!/img-src[^;]*file:/.test(LOCAL_FILE_CSP), 'img-src 不放行 file:（本地图片走 data URL 水合，不开读任意本地文件的口子）', LOCAL_FILE_CSP)
  ok(/media-src[^;]*media-relay:/.test(LOCAL_FILE_CSP), 'media-src 放行 media-relay: 中转流', LOCAL_FILE_CSP)
  ok(/media-src[^;]*https:/.test(LOCAL_FILE_CSP), 'media-src 放行远程媒体', LOCAL_FILE_CSP)
  ok(/media-src[^;]*blob:/.test(LOCAL_FILE_CSP), 'media-src 放行 blob 媒体', LOCAL_FILE_CSP)
  ok(/media-src[^;]*data:/.test(LOCAL_FILE_CSP), 'media-src 放行 data 媒体', LOCAL_FILE_CSP)
  ok(/frame-src[^;]*blob:/.test(LOCAL_FILE_CSP), 'frame-src 放行 blob（内置 EPUB 浏览器把章节 XHTML 装进 iframe）', LOCAL_FILE_CSP)
  ok(LOCAL_FILE_CSP.includes("connect-src 'self' llm-proxy:"), '网络出口仍只留 llm-proxy', LOCAL_FILE_CSP)
  ok(LOCAL_FILE_CSP.includes("default-src 'self'"), '默认仍只允许本地资源', LOCAL_FILE_CSP)
  ok(!/default-src[^;]*[*]/.test(LOCAL_FILE_CSP), 'CSP 没有被放成通配', LOCAL_FILE_CSP)
}

/* ---------- 10. Proxy allowlist and forward targets (local http must work too) ---------- */

/**
 * This section guards a combination the docs claim to support but that never worked: local Ollama /
 * vLLM and many intranet gateways are plaintext http, while the rewritten `llm-proxy://host/path` in
 * the renderer has no scheme, and the main process used to prepend https everywhere — the TLS
 * handshake fails outright, and the error was just a 'forward failed'.
 *
 * The scheme now syncs along with the allowlist; the criterion was extracted to electron/proxy-core
 * (no electron import, runnable in Node).
 */
export function proxyTests() {
  ok(parseOrigin('api.deepseek.com') === 'https://api.deepseek.com', '白名单项不带协议时按 https 兜底（历史行为）')
  ok(parseOrigin('http://127.0.0.1:11434') === 'http://127.0.0.1:11434', '明文地址：协议、host、端口都保住（本地 Ollama 就是这一条）')
  ok(parseOrigin('https://API.DeepSeek.com') === 'https://api.deepseek.com', '大小写不敏感')
  ok(parseOrigin('http://[::1]:8080') === 'http://[::1]:8080', 'IPv6 带方括号也认')
  ok(parseOrigin('https://api.foo.com/v1') === null, '带路径的整条地址不收（白名单只收目标地址）')
  ok(parseOrigin('ftp://api.foo.com') === null, '非 http(s) 协议不收')
  ok(parseOrigin('') === null && parseOrigin(null) === null, '空值不收')

  const allowed = originSet(['https://api.deepseek.com', 'http://127.0.0.1:11434'])
  ok(allowed.size === 2, '白名单是「目标地址」的集合，同一个 host 两种协议算两条', [...allowed])

  /*
   * This section pins down **why the port gets lost**: `llm-proxy:` is not a special scheme in the URL
   * spec, so Chromium parses its authority as an opaque host — `llm-proxy://127.0.0.1:8799/x` goes in,
   * and the resulting href keeps only `llm-proxy://127.0.0.1/x`; the port is gone at fetch time.
   * The target address therefore cannot live in the authority; the first assertion below guards this
   * shape (Node's URL implementation differs from Chromium — it **keeps** the port, so this trap
   * cannot be reproduced in Node; it can only be guarded by shape).
   */
  const proxied = toProxyUrl('http://127.0.0.1:8799/v1/chat/completions') ?? ''
  ok(new URL(proxied).host === 'target', '代理地址的 authority 只放占位 host，不放真实目标', proxied)
  ok(proxied.includes('127.0.0.1%3A8799'), '目标地址连端口一起进查询串，谁也丢不掉它', proxied)
  ok(proxied.endsWith('/v1/chat/completions?__unyra_origin=http%3A%2F%2F127.0.0.1%3A8799'), '路径与参数形状稳定', proxied)

  const round = (target: string): string | null => {
    const p = toProxyUrl(target)
    return p ? forwardTarget(allowed, new URL(p)) : null
  }
  ok(
    round('http://127.0.0.1:11434/v1/chat/completions') === 'http://127.0.0.1:11434/v1/chat/completions',
    '明文 + 端口：往返一字不差（这两个原先都留不下来）',
    round('http://127.0.0.1:11434/v1/chat/completions'),
  )
  ok(
    round('https://api.deepseek.com/chat/completions?stream=true') === 'https://api.deepseek.com/chat/completions?stream=true',
    '原有查询串保留，捎带目标地址的那个参数被摘掉',
    round('https://api.deepseek.com/chat/completions?stream=true'),
  )
  ok(round('http://evil.example.com/v1') === null, '白名单外的目标回 null（调用方据此回 403，不做开放代理）')
  ok(forwardTarget(originSet([]), new URL(proxied)) === null, '空名单什么都不放行')
  ok(forwardTarget(allowed, new URL('llm-proxy://target/v1')) === null, '没带目标地址的请求不放行')
  ok(parseOrigin('https://a.com:8443') === 'https://a.com:8443', '非默认端口原样保留')
  ok(parseOrigin('https://a.com:443') === 'https://a.com:443', '显式写的默认端口也收（渲染层不会这么写）')
  ok(toProxyUrl('file:///tmp/x') === null, '非 http(s) 地址不做改写')
  ok(toProxyUrl('llm-proxy://target/x') === null, '已经是代理地址的不再二次包装')
}
/**
 * Shortcuts: parsing / formatting / normalization of combo strings, plus the two rules of the
 * registry itself.
 *
 * A mistake here doesn't fail loudly either — the user presses a combo and nothing happens, or after
 * saving a changed key to setting.yaml it reads back as another key. This pins the 'string ↔ combo'
 * round-trip.
 */
export function shortcutTests(): void {
  ok(canonicalCombo('ctrl+shift+k') === 'Ctrl+Shift+K', '小写、乱序都归一到规范写法', canonicalCombo('ctrl+shift+k'))
  ok(canonicalCombo('Shift+Ctrl+K') === 'Ctrl+Shift+K', '修饰键的顺序是固定的（写进文件的必须收敛成一种）')
  ok(canonicalCombo('⌘+K') === 'Win+K', 'mac 的 ⌘ 折成 Win（同一套存储格式）')
  ok(canonicalCombo('⌘K') === '⌘K', '不写 + 的 mac 写法当成一个未知主键原样留着（不猜、不乱折）')
  ok(parseCombo('Alt+S')?.alt === true && parseCombo('Alt+S')?.key === 'S', 'Alt+S 解析成 alt + S')
  ok(parseCombo('K')?.key === 'K' && parseCombo('K')?.ctrl === false, '光一个字母也能解析（拦不拦是 setShortcut 的事）')
  ok(parseCombo('Ctrl+') === null, '缺主键的串不认')
  ok(parseCombo('Ctrl+K+L') === null, '两个主键的串不认')
  ok(parseCombo('') === null, '空串不认')
  ok(formatCombo(parseCombo('Ctrl+Space') as KeyCombo) === 'Ctrl+Space', '空格键统一写成 Space（不写成一个看不见的空格）')
  ok(parseCombo('Ctrl+ ') === null, '只有修饰键、主键是空白的串不认（解析时会把空白 token 滤掉）')
  ok(keyLabel('Space') === 'Space' && keyLabel('ArrowUp') === '↑', '显示名：空格与方向键给人看的写法')
  ok(comboLabel('Ctrl+Shift+K') === 'Ctrl + Shift + K', '显示时修饰键之间留空格', comboLabel('Ctrl+Shift+K'))
  ok(normalizeKeyName('Control') === null, '纯修饰键不算主键（半截组合不该触发）')
  const ids = SHORTCUT_DEFS.map((d) => d.id)
  ok(new Set(ids).size === ids.length, 'id 不重复（重复会让改键改到另一条上）')
  ok(SHORTCUT_DEFS.every((d) => parseCombo(d.def) !== null), '每条默认组合都解析得出来')
  // Voice input changed in 2026-11 from 'hold Ctrl+T to talk' to the microphone button on the input box (record then recognize, Space to end),
  // so that binding was removed: **it must no longer be attached to any combo** — keeping it would only mean pressing it does nothing.
  ok(!ids.includes('voice.input'), '语音输入不再占快捷键（入口是输入框上的话筒）')
  ok(SHORTCUT_DEFS.map((d) => d.def).length === new Set(SHORTCUT_DEFS.map((d) => d.def)).size, '默认组合之间不撞')
}

/**
 * Reconciliation between the super-doc theme variable list (lib/themeTokens) and the stylesheet.
 *
 * It checks src/styles/theme.css, not src/index.css: after the stylesheet was split by functional
 * domain (see docs/refactor-plan.md), the @theme block lives in theme.css, and index.css keeps only
 * @import.
 *
 * This list is maintained by hand (counting live CSSOM would hit cross-origin limits in the packaged
 * build). Missing variables fail quietly: a newly added theme variable is unavailable to the
 * super-doc, or an extra listed one gets an injected empty value — no errors either way. Line-by-line
 * comparison makes both sides go red at once: adding a variable and forgetting the list, or deleting
 * one and leaving it in the list, are both failures.
 */
export function themeTokensTests(): void {
  const inCss = new Set([...themeCss.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((m) => m[1]))
  ok(inCss.size > 20, '前置：从 theme.css 里数出了成建制的主题变量', inCss.size)
  for (const name of THEME_VAR_NAMES) {
    ok(inCss.has(name), '名单里的 ' + name + ' 在 theme.css 里真的存在')
    inCss.delete(name)
  }
  ok(inCss.size === 0, 'theme.css 里的主题变量全部进了名单（新加变量记得同步 themeTokens）', [...inCss])
}
