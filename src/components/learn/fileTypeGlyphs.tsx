/*
 * Office / 电子书这几类文件的专属字形。
 *
 * `@react-symbols/icons` 已经覆盖代码、图片、音视频、压缩包等一大票扩展名，
 * 但 docx / epub / pptx 这些常用格式在它的表里没有条目，会落到默认的灰纸页。
 * 这里只补它缺的那几族——同一张「折角纸」底、不同色标与白色符号：
 * 一眼能分出 Word、表格、幻灯片、电子书，不必再靠文件名猜。
 *
 * 16px 是页签与资源管理器的主尺寸（项目树会缩到 12px），所以字形都按
 * 「填色纸页 + 白色粗符号」画，不依赖小字号文字。
 */
import type { SVGProps } from 'react'

type GlyphProps = SVGProps<SVGSVGElement>

/** 一张带右上折角的纸：所有文档族共用的底 */
function Paper({ color, children, ...props }: GlyphProps & { color: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" {...props}>
      <path
        d="M2.7 1.7h6.5l4.1 4.1v8.3c0 .8-.6 1.4-1.4 1.4H2.7c-.8 0-1.4-.6-1.4-1.4V3.1c0-.8.6-1.4 1.4-1.4Z"
        fill={color}
      />
      <path d="M9.2 1.7v3.1c0 .7.6 1.3 1.3 1.3h3.1" fill="#fff" opacity=".26" />
      {children}
    </svg>
  )
}

/** Word 族：蓝色纸页 + 白色 W */
export function WordFileGlyph(props: GlyphProps) {
  return (
    <Paper color="#2B579A" {...props}>
      <path
        d="M4.4 10.5 5.9 6.1 7.2 8.8 8.5 6.1 10 10.5"
        fill="none"
        stroke="#fff"
        strokeWidth="1.05"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Paper>
  )
}

/** 表格族：绿色纸页 + 白色网格 */
export function SheetFileGlyph(props: GlyphProps) {
  return (
    <Paper color="#217346" {...props}>
      <rect x="4.1" y="6.8" width="7.8" height="4.8" rx=".5" fill="none" stroke="#fff" strokeWidth=".8" />
      <path d="M4.1 8.4h7.8M4.1 10h7.8M6.7 6.8v4.8M9.3 6.8v4.8" stroke="#fff" strokeWidth=".72" fill="none" />
    </Paper>
  )
}

/** 幻灯片族：橙色纸页 + 白色柱状图 */
export function SlidesFileGlyph(props: GlyphProps) {
  return (
    <Paper color="#D24726" {...props}>
      <rect x="4.3" y="8.7" width="1.7" height="2.2" rx=".2" fill="#fff" />
      <rect x="6.9" y="7.1" width="1.7" height="3.8" rx=".2" fill="#fff" />
      <rect x="9.5" y="5.9" width="1.7" height="5" rx=".2" fill="#fff" />
    </Paper>
  )
}

/** 电子书族：紫色纸页 + 白色翻开的书 */
export function EbookFileGlyph(props: GlyphProps) {
  return (
    <Paper color="#7C3AED" {...props}>
      <path d="M3.8 6.2c1.5-.6 3-.6 4.2.2v5.6c-1.2-.8-2.7-.8-4.2-.2V6.2Z" fill="#fff" />
      <path d="M12.2 6.2c-1.5-.6-3-.6-4.2.2v5.6c1.2-.8 2.7-.8 4.2-.2V6.2Z" fill="#fff" opacity=".86" />
      <path d="M8 6.5v5.6" stroke="#7C3AED" strokeWidth=".38" opacity=".5" />
    </Paper>
  )
}

/** 试卷族：琥珀纸页 + 白色题行与勾选 */
export function ExamFileGlyph(props: GlyphProps) {
  return (
    <Paper color="#B45309" {...props}>
      <path d="M4.2 6.1h5.2M4.2 8.1h5.2M4.2 10.1h3.1" stroke="#fff" strokeWidth=".85" strokeLinecap="round" />
      <path d="m9.9 9.9 1.1 1.1 2-2.2" fill="none" stroke="#fff" strokeWidth=".95" strokeLinecap="round" strokeLinejoin="round" />
    </Paper>
  )
}

/** 课堂族：青绿纸页 + 白色播放三角 */
export function ClassroomFileGlyph(props: GlyphProps) {
  return (
    <Paper color="#0F766E" {...props}>
      <rect x="3.8" y="6.2" width="8.4" height="5.4" rx=".9" fill="none" stroke="#fff" strokeWidth=".85" />
      <path d="M7.1 7.8v2.8l2.6-1.4z" fill="#fff" />
    </Paper>
  )
}

/** 超级文档族：靛蓝纸页 + 白色四角星，和普通 HTML 明确分开 */
export function SuperdocFileGlyph(props: GlyphProps) {
  return (
    <Paper color="#4F46E5" {...props}>
      <path d="M8 4.9l.85 2.25L11.1 8l-2.25.85L8 11.1l-.85-2.25L4.9 8l2.25-.85z" fill="#fff" />
      <circle cx="11.2" cy="10.9" r=".65" fill="#fff" opacity=".8" />
    </Paper>
  )
}
