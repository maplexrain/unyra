/**
 * 文档围栏渲染的公共上下文。
 *
 * 原来这部分类型跟着「Markdown 文档插件」走；插件类别删除后，内置围栏
 * （plot / mermaid / videos / quote / aiqa / pisc / component）仍需要同一组工具，
 * 于是独立在这里，避免渲染器反过来依赖插件宿主。
 */
import { escapeHtml } from './htmlEscape'

export { escapeHtml }

/**
 * 把一整段源码塞进 data-* 属性。
 *
 * 用 encodeURIComponent 而不是 HTML 转义：源码里什么都有（引号、换行、反引号），
 * 与 HTML 的转义规则互相干扰时最难查；编码之后属性里只剩安全字符，hydrate 再解回来。
 */
export function encodeAttr(s: string): string {
  return encodeURIComponent(s)
}

/** encodeAttr 的反向操作；属性不在时给空串 */
export function decodeAttr(raw: string | null | undefined): string {
  if (!raw) return ''
  try {
    return decodeURIComponent(raw)
  } catch {
    // 手改过的 HTML 里可能是半截编码：原样返回好过抛异常
    return raw
  }
}

/** parse 期交给内置围栏渲染器的工具 */
export interface FenceRenderContext {
  /** 文本转义 */
  escape: typeof escapeHtml
  /** 源码 → 可安全放进属性的字符串 */
  attr: typeof encodeAttr
}
