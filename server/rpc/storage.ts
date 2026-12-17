import os from 'node:os'
import path from 'node:path'
import {
  baseFileRead,
  baseFileWrite,
} from '../../electron/base/files'
import {
  copyPath,
  listDir,
  mkdirPath,
  movePath,
  readSession,
  readText,
  readYaml,
  removePath,
  writeSession,
  writeText,
  writeYaml,
} from '../../electron/storage/files'
import {
  readBinary,
  readImage,
  writeBinary,
  writeImage,
} from '../../electron/storage/binary'
import {
  currentRoot,
  defaultRoot,
  pickRoot,
  setRoot,
} from '../../electron/storage/settings'
import { flushSync } from '../../electron/storage/flush'
import { setWsWatchList } from '../../electron/storage/ws'
import { registerServerRpc } from './registry'

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

const mimeOf = (filePath: unknown): string =>
  MIME_BY_EXT[path.extname(String(filePath || '')).toLowerCase()] || 'application/octet-stream'

async function readLocalBinary(filePath: unknown): Promise<
  { ok: true; mime: string; dataUrl: string | null } | { ok: false; error: string }
> {
  const res = await baseFileRead(filePath, { encoding: 'base64', maxBytes: 32 * 1024 * 1024 })
  if (!res.ok) return { ok: false, error: res.error }
  const mime = mimeOf(filePath)
  return { ok: true, mime, dataUrl: `data:${mime};base64,${res.content}` }
}

export function registerStorageRpc(): void {
  /* ---------- storage (data root) ---------- */
  registerServerRpc('storage:info', () => ({
    root: currentRoot(),
    defaultRoot: defaultRoot(),
    isDefault: currentRoot() === defaultRoot(),
    cwd: process.cwd(),
    homedir: os.homedir(),
  }))
  registerServerRpc('storage:setRoot', (dir?: string) => setRoot(dir))
  registerServerRpc('storage:pickRoot', () => pickRoot())
  registerServerRpc('storage:list', (rel: unknown) => listDir(rel))
  registerServerRpc('storage:read', (rel: unknown) => readText(rel))
  registerServerRpc('storage:write', (rel: unknown, content: unknown) => writeText(rel, content))
  registerServerRpc('storage:writeImage', (rel: unknown, dataUrl: unknown) => writeImage(rel, dataUrl))
  registerServerRpc('storage:readImage', (rel: unknown) => readImage(rel))
  registerServerRpc('storage:writeBinary', (rel: unknown, dataUrl: unknown) => writeBinary(rel, dataUrl))
  registerServerRpc('storage:readBinary', (rel: unknown) => readBinary(rel))
  registerServerRpc('storage:move', (from: unknown, to: unknown) => movePath(from, to))
  registerServerRpc('storage:copy', (from: unknown, to: unknown) => copyPath(from, to))
  registerServerRpc('storage:remove', (rel: unknown) => removePath(rel))
  registerServerRpc('storage:mkdir', (rel: unknown) => mkdirPath(rel))
  registerServerRpc('storage:reveal', () => ({ ok: true }))
  registerServerRpc('storage:readYaml', (rel: unknown) => readYaml(rel))
  registerServerRpc('storage:writeYaml', (rel: unknown, data: unknown) => writeYaml(rel, data))
  registerServerRpc('storage:readSession', () => readSession())
  registerServerRpc('storage:writeSession', (data: unknown) => writeSession(data))
  registerServerRpc('storage:flush', (items: unknown) => flushSync(items))
  registerServerRpc('ws:watch', (dirs: unknown) => setWsWatchList(dirs))

  /* ---------- local external files (WebUI runs on the server host) ---------- */
  registerServerRpc('local:read', (p: unknown) => baseFileRead(p))
  registerServerRpc('local:write', (p: unknown, content: unknown) => baseFileWrite(p, content))
  registerServerRpc('local:writeBytes', (p: unknown, bytes: unknown) =>
    baseFileWrite(p, bytes, { encoding: 'base64', overwrite: true }),
  )
  registerServerRpc('local:readMedia', (p: unknown) => readLocalBinary(p))
  registerServerRpc('local:readBytes', (p: unknown) => readLocalBinary(p))
  registerServerRpc('local:readAttach', (p: unknown) => baseFileRead(p))
  registerServerRpc('local:reveal', () => ({ ok: true }))
  registerServerRpc('local:ensureVimConfig', () => ({ ok: true, path: path.join(os.tmpdir(), '.vimrc'), created: true }))
  registerServerRpc('local:pick', () => ({ ok: false, canceled: true }))
  registerServerRpc('local:pickAttach', () => ({ ok: false, canceled: true }))
  registerServerRpc('local:watch', () => ({ ok: true }))
}