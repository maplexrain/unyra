/**
 * `moji-pdf://` 只读协议：PDF 原文流式读取 + pdf.js 的 cmap / 标准字体资源。
 *
 * 为什么需要它（两个各自独立的理由）：
 * 1. **加载**：以前 PDF 走 `local:readMedia` 回 base64 dataUrl，一份 100MB 的扫描书要
 *    经历「读文件 → base64 → atob 逐字节还原 → 再复制一份给 pdf.js」；主进程还有
 *    200MB 上限。pdf.js 直接吃 URL 就会按 Range 分段请求，首屏不必等整份文件，
 *    内存也不再翻三倍。
 * 2. **字体资源**：cMap 与 standard_fonts 是 pdf.js worker 里**按 URL fetch** 的，
 *    而 worker 里 fetch `file://` 一律被 Chromium 拦（见 learn/pdfRender 顶部的注释）。
 *    没有 cmap，未内嵌字体的 CJK PDF 会缺字；没有标准字体，未嵌入的西文字体退化成
 *    替代字体。这两个目录随包带着，只是缺一个能 fetch 的地址。
 *
 * 两条路由：
 * - `moji-pdf://doc/<encodeURIComponent(绝对路径)>` —— `application/pdf`，支持 Range；
 * - `moji-pdf://res/cmaps/<文件名>` 与 `moji-pdf://res/fonts/<文件名>` —— 随包资源。
 *
 * 安全边界与 `local:readMedia` 同一把尺子：doc 只认**绝对路径 + .pdf 后缀 + 真实文件**；
 * res 只认 pdfjs-dist 目录下、文件名不含路径分隔符的那两类资源。别的什么都拿不到。
 */
import { app, protocol } from 'electron'
import { createReadStream } from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'

const notFound = (): Response => new Response('Not found', { status: 404 })

/** 随包的 pdfjs-dist 目录：dev 是仓库根，打包后是 asar 根（pdfjs-dist 是运行时依赖） */
function pdfjsRoot(): string {
  return path.join(app.getAppPath(), 'node_modules', 'pdfjs-dist')
}

/**
 * 资源目录白名单：路由名 → pdfjs-dist 下的真实目录。
 * 只开放 pdf.js 真正会去 fetch 的四类：预定义 CMap、未嵌入字体的兜底、JPX 解码 wasm、
 * ICC 色彩描述（后两者不配时，含 JPEG2000 图或非 sRGB 文档的页会渲染失败或偏色）。
 */
const RES_DIRS: Record<string, string> = { cmaps: 'cmaps', fonts: 'standard_fonts', wasm: 'wasm', iccs: 'iccs' }

/** 文件名白名单：不允许任何路径成分（`..`、分隔符、盘符都进不来） */
const SAFE_NAME = /^[A-Za-z0-9._-]+$/

/** wasm 必须给 application/wasm，`WebAssembly.compileStreaming` 认 MIME */
const RES_TYPES: Record<string, string> = { wasm: 'application/wasm', ttf: 'font/ttf', otf: 'font/otf' }

function resType(name: string): string {
  return RES_TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream'
}

/**
 * 读一个文件并回 Response。带 Range 时回 206 —— pdf.js 靠这个做分段加载：
 * 先取尾部的交叉引用表，再按需取页，扫描书首屏才不用等整份文件。
 */
async function serveFile(full: string, rangeHeader: string | null, contentType: string): Promise<Response> {
  let stat: Awaited<ReturnType<typeof fsp.stat>>
  try {
    stat = await fsp.stat(full)
  } catch {
    return notFound()
  }
  if (!stat.isFile()) return notFound()
  const size = stat.size
  const m = rangeHeader ? /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim()) : null
  // 多段 Range（逗号分隔）不处理：整份回给对方，语义仍然正确
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    }
    return new Response(Readable.toWeb(createReadStream(full, { start, end })) as unknown as ReadableStream, {
      status: 206,
      headers: {
        'content-type': contentType,
        'content-length': String(end - start + 1),
        'content-range': `bytes ${start}-${end}/${size}`,
        'accept-ranges': 'bytes',
        'cache-control': 'no-cache',
        'access-control-allow-origin': '*',
      },
    })
  }
  return new Response(Readable.toWeb(createReadStream(full)) as unknown as ReadableStream, {
    headers: {
      'content-type': contentType,
      'content-length': String(size),
      'accept-ranges': 'bytes',
      'cache-control': 'no-cache',
      'access-control-allow-origin': '*',
    },
  })
}

/** `moji-pdf://doc/<编码后的绝对路径>`：只认绝对路径的 .pdf */
async function serveDoc(url: URL, request: Request): Promise<Response> {
  let abs: string
  try {
    abs = decodeURIComponent(url.pathname.replace(/^\//, ''))
  } catch {
    return notFound()
  }
  if (!abs || !path.isAbsolute(abs) || path.extname(abs).toLowerCase() !== '.pdf') return notFound()
  return serveFile(abs, request.headers.get('range'), 'application/pdf')
}

/** `moji-pdf://res/{cmaps|fonts|wasm|iccs}/<文件名>` */
async function serveRes(url: URL): Promise<Response> {
  let parts: string[]
  try {
    parts = url.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p))
  } catch {
    return notFound()
  }
  const dir = parts.length === 2 ? RES_DIRS[parts[0]!] : undefined
  if (!dir || !SAFE_NAME.test(parts[1]!)) return notFound()
  const root = path.resolve(pdfjsRoot(), dir)
  const full = path.resolve(root, parts[1]!)
  if (full !== root && !full.startsWith(root + path.sep)) return notFound()
  return serveFile(full, null, resType(parts[1]!))
}

async function serve(request: Request): Promise<Response> {
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return notFound()
  }
  if (url.hostname === 'doc') return serveDoc(url, request)
  if (url.hostname === 'res') return serveRes(url)
  return notFound()
}

export function registerPdfProtocol(): void {
  protocol.handle('moji-pdf', serve)
}
