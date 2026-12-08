/**
 * 把注解悬浮卡的几何 / 字号从 shared/annotationTipDefs 写进 documentElement 的 CSS 变量。
 *
 * 为什么不在 CSS 里直接写数字：网页页签的注入脚本只能拿字面量，
 * 数字留在 TS 一处，CSS 只引用变量，改一次三边一起变（见 annotation.css 的 --annot-tip-*）。
 */
import { annotTipCssVars } from '../../../shared/annotationTipDefs'

export function applyAnnotationTipVars(root: HTMLElement = document.documentElement): void {
  const vars = annotTipCssVars()
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value)
}
