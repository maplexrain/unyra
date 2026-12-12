/*
 * 文件类型图标的纯数据：扩展名 → 分类，以及 `@react-symbols/icons` 缺的几族映射。
 *
 * 单独放纯 TS 文件，不让组件文件导出常量 / 纯函数——保持 Fast Refresh 只导出组件。
 */
import type { FC, SVGProps } from 'react'
import type { ExtensionType } from '@react-symbols/icons/utils'
import { extOf } from '../../learn/tabs'
import { EbookFileGlyph, SheetFileGlyph, SlidesFileGlyph, WordFileGlyph } from './fileTypeGlyphs'

export type FileIconKind =
  | 'word'
  | 'sheet'
  | 'slides'
  | 'pdf'
  | 'ebook'
  | 'text'
  | 'markdown'
  | 'code'
  | 'data'
  | 'image'
  | 'audio'
  | 'video'
  | 'archive'
  | 'font'
  | 'unknown'

const kindByExt: Record<string, FileIconKind> = {}
function register(kind: FileIconKind, exts: readonly string[]): void {
  for (const ext of exts) kindByExt[ext] = kind
}

register('word', ['doc', 'docx', 'docm', 'dot', 'dotm', 'dotx', 'odt', 'ott', 'rtf', 'pages', 'wps', 'xps', 'oxps'])
register('sheet', ['xls', 'xlsx', 'xlsm', 'xlsb', 'ods', 'numbers', 'csv', 'tsv', 'psv'])
register('slides', ['ppt', 'pptx', 'pptm', 'pps', 'ppsm', 'ppsx', 'odp', 'key'])
register('pdf', ['pdf'])
register('ebook', ['epub', 'mobi', 'azw', 'azw3', 'fb2', 'lit', 'djvu'])
register('text', ['txt', 'text', 'log'])
register('markdown', ['md', 'markdown', 'mdx'])
register('data', ['json', 'jsonc', 'json5', 'xml', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'sql', 'db', 'sqlite', 'ipynb'])
register('image', ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg', 'tif', 'tiff', 'avif', 'heic', 'heif', 'psd', 'raw'])
register('audio', ['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus', 'wma', 'aiff'])
register('video', ['mp4', 'mkv', 'mov', 'avi', 'webm', 'wmv', 'flv', 'm4v', 'mpg', 'mpeg', 'ogv'])
register('archive', ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso', 'dmg', 'deb', 'rpm', 'cab'])
register('font', ['woff', 'woff2', 'ttf', 'otf', 'eot'])
register('code', [
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'go', 'rs', 'java', 'kt', 'kts',
  'c', 'h', 'cc', 'cpp', 'cxx', 'cs', 'php', 'rb', 'swift', 'scala', 'sh', 'bash',
  'zsh', 'bat', 'ps1', 'lua', 'pl', 'r', 'html', 'htm', 'css', 'scss', 'sass', 'less',
  // LaTeX 一族：源码与它的几个「同一项目里的文本」
  'tex', 'latex', 'sty', 'cls', 'bib',
])

/** 扩展名 → 图标分类（没有扩展名或未知类型返回 unknown） */
export function fileIconKind(name: string): FileIconKind {
  const ext = extOf(name).slice(1)
  return kindByExt[ext] ?? 'unknown'
}

/** `@react-symbols/icons` 缺的几族：扩展名不带点 */
export const customExtensionIcons: ExtensionType = {
  doc: WordFileGlyph,
  docx: WordFileGlyph,
  docm: WordFileGlyph,
  dot: WordFileGlyph,
  dotm: WordFileGlyph,
  dotx: WordFileGlyph,
  odt: WordFileGlyph,
  ott: WordFileGlyph,
  rtf: WordFileGlyph,
  pages: WordFileGlyph,
  wps: WordFileGlyph,
  xps: WordFileGlyph,
  oxps: WordFileGlyph,
  xls: SheetFileGlyph,
  xlsx: SheetFileGlyph,
  xlsm: SheetFileGlyph,
  xlsb: SheetFileGlyph,
  ods: SheetFileGlyph,
  numbers: SheetFileGlyph,
  csv: SheetFileGlyph,
  tsv: SheetFileGlyph,
  psv: SheetFileGlyph,
  ppt: SlidesFileGlyph,
  pptx: SlidesFileGlyph,
  pptm: SlidesFileGlyph,
  pps: SlidesFileGlyph,
  ppsm: SlidesFileGlyph,
  ppsx: SlidesFileGlyph,
  odp: SlidesFileGlyph,
  key: SlidesFileGlyph,
  epub: EbookFileGlyph,
  mobi: EbookFileGlyph,
  azw: EbookFileGlyph,
  azw3: EbookFileGlyph,
  fb2: EbookFileGlyph,
  lit: EbookFileGlyph,
  djvu: EbookFileGlyph,
}

/** 给测试 / 调试用的导出，避免测试自己复制一份映射表 */
export const fileTypeIconGlyphs: Record<string, FC<SVGProps<SVGSVGElement>>> = customExtensionIcons
