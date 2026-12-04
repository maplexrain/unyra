/**
 * PDF 的地址口径：把本地路径与 pdf.js 资源变成 `moji-pdf://` 地址。
 *
 * 主进程那边对应的处理器在 electron/pdf-protocol.ts，两条路由：
 * `doc/<编码后的绝对路径>`（支持 Range 的 application/pdf）与
 * `res/{cmaps|fonts|wasm|iccs}/<文件名>`（随包资源）。
 *
 * 为什么不写死字符串：路由、编码与「相对路径补全」这三件事只要有一处写歪，
 * 表现都是「页面空白、控制台一句 fetch failed」，所以集中到这里，单测钉住。
 */
import { userAbsPrefix } from '../lib/storage'

/** doc 路由前缀（尾部斜杠不能省：后面直接拼 encodeURIComponent 的结果） */
export const PDF_DOC_ROUTE = 'moji-pdf://doc/'
/** 随包资源前缀（pdf.js 直接拼文件名，尾斜杠不能省） */
export const PDF_CMAP_URL = 'moji-pdf://res/cmaps/'
export const PDF_FONT_URL = 'moji-pdf://res/fonts/'
export const PDF_WASM_URL = 'moji-pdf://res/wasm/'
export const PDF_ICC_URL = 'moji-pdf://res/iccs/'

/** 绝对路径 → doc 地址。路径里的反斜杠统一成斜杠，平台无关且不必再转义 */
export function pdfDocUrl(absPath: string): string {
  return PDF_DOC_ROUTE + encodeURIComponent(absPath.replace(/\\/g, '/'))
}

/** pdf.js 的四类随包资源：CMap、标准字体、JPX wasm、ICC 色彩描述 */
export function pdfResourceUrls(): {
  cMapUrl: string
  standardFontDataUrl: string
  wasmUrl: string
  iccUrl: string
} {
  return { cMapUrl: PDF_CMAP_URL, standardFontDataUrl: PDF_FONT_URL, wasmUrl: PDF_WASM_URL, iccUrl: PDF_ICC_URL }
}

/**
 * 渲染层拿到的 `path` 有两种：拖进来的外部文件（绝对路径）与工作区文档（相对用户目录）。
 * 只有绝对路径才能进协议，所以相对路径按 `{根}/users/{uid}` 前缀补全；补不出来回 null，
 * 调用方退回原来的字节读取（`storage:readBinary`）。
 */
export function absolutePdfPath(rawPath: string): string | null {
  const p = (rawPath || '').trim()
  if (!p) return null
  const slash = p.replace(/\\/g, '/')
  // Windows 盘符 / UNC / POSIX 绝对路径：原样用
  if (/^[a-zA-Z]:\//.test(slash) || slash.startsWith('//') || slash.startsWith('/')) return slash
  const prefix = userAbsPrefix()
  if (!prefix) return null
  return prefix.replace(/\\/g, '/').replace(/\/+$/, '') + '/' + slash.replace(/^\/+/, '')
}
