/*
 * Pure data for file-type icons: extension → category, plus the few mapping families
 * missing from `@react-symbols/icons`.
 *
 * Kept in a standalone .ts file: component files do not export constants / pure
 * functions — Fast Refresh should export components only.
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
  | 'exam'
  | 'classroom'
  | 'superdoc'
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
  // LaTeX family: source and its few 'same-project text' companions
  'tex', 'latex', 'sty', 'cls', 'bib',
])

/** The second suffix also participates in detection: .exam.xml / .lesson.xml are both xml, but icons must differ */
export function fileIconKind(name: string): FileIconKind {
  const norm = name.replace(/\\/g, '/')
  const base = norm.split('/').pop()?.split(/[?#]/, 1)[0] ?? name
  if (/\.exam\.xml$/i.test(base)) return 'exam'
  if (/\.lesson\.xml$/i.test(base)) return 'classroom'
  if (/\.superdoc\.html?$/i.test(base)) return 'superdoc'
  // The super document's real on-disk directory is docs/.../superdocs/<name>.html; the page itself has no second suffix,
  // and the explorer must also show the super-document icon when it sees this directory.
  if (/\/superdocs\/[^/]+\.html?$/i.test(norm)) return 'superdoc'
  const ext = extOf(name).slice(1)
  return kindByExt[ext] ?? 'unknown'
}

/** The few families missing from `@react-symbols/icons`: extension without the dot */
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

/** Export for tests / debugging, so tests do not copy their own mapping table */
export const fileTypeIconGlyphs: Record<string, FC<SVGProps<SVGSVGElement>>> = customExtensionIcons
