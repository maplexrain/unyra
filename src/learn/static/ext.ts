/** What this file owns: extension / type / mime derivation and display name — file name in, editable-or-not out. */

import type { ResourceType, StaticResource } from './types'

/* ---------- Extension / type / mime ---------- */

/** Extensions recognized as text. A misjudgment turns 'editable' into 'not editable', so only the common ones are taken here */
const TEXT_EXTS = new Set([
  'md', 'markdown', 'txt', 'text', 'json', 'jsonc', 'csv', 'tsv', 'yaml', 'yml',
  'xml', 'html', 'htm', 'css', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py',
  'java', 'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'sh', 'bat',
  'ps1', 'sql', 'log', 'tex', 'ini', 'toml', 'conf', 'env', 'srt', 'vtt',
])

const EXT_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  zip: 'application/zip',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
  csv: 'text/csv',
  yaml: 'text/yaml',
  yml: 'text/yaml',
  xml: 'text/xml',
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  ts: 'text/plain',
}

/** Take the extension from the file name: lowercased, no dot; empty string when there is no extension */
export function extOf(fileName: string): string {
  const base = fileName.trim().replace(/[\\/]+/g, '/').split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  // A leading-dot hidden file (.gitignore) does not count as 'extension gitignore'
  if (dot <= 0 || dot === base.length - 1) return ''
  return base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** File name without extension (display name); pasted / dragged entries may have no name */
export function baseNameOf(fileName: string): string {
  const base = fileName.trim().replace(/[\\/]+/g, '/').split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  const name = dot > 0 ? base.slice(0, dot) : base
  return name.trim()
}

export const typeOfExt = (ext: string): ResourceType => (TEXT_EXTS.has(ext) ? 'text' : 'binary')

export const mimeOfExt = (ext: string): string =>
  EXT_MIME[ext] ?? (typeOfExt(ext) === 'text' ? 'text/plain' : 'application/octet-stream')

/** Image-kind assets: the ones that can be inlined in a document and shown to the model */
export const isImageExt = (ext: string): boolean => mimeOfExt(ext).startsWith('image/')

/** Display name + extension in the manifest, e.g. \`cover.png\` */
export function fileNameOf(res: StaticResource): string {
  return res.ext ? res.name + '.' + res.ext : res.name
}

/** Short id: used in the manifest list to tell same-name resources apart (the full uuid is too long to read) */
export const shortUuid = (uuid: string): string => uuid.slice(0, 8)
