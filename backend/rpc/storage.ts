import os from 'node:os'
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
import { readBinary, readImage, writeBinary, writeImage } from '../../electron/storage/binary'
import { flushSync } from '../../electron/storage/flush'
import { setWsWatchList } from '../../electron/storage/ws'
import {
  currentRoot,
  dataRootRiskOf,
  defaultRoot,
  loadGlobal,
  noticeSettings,
  pickRoot,
  setNoticeSettings,
  setRoot,
} from '../../electron/storage/settings'
import {
  ensureVimConfig,
  readLocal,
  readLocalBytes,
  readLocalMedia,
  writeLocal,
  writeLocalBytes,
} from '../../electron/storage/local'
import { readAttach } from '../../electron/storage/attach'
import type { NoticeSettings } from '../../shared/ipc'
import type { RpcRegister } from './types'

/** Host-specific hooks for native dialogs / shell integration / local watchers. */
export interface StorageRpcHost {
  revealStorage(rel: unknown): unknown
  revealLocal(p: unknown): unknown
  pickLocal(): unknown
  pickAttach(): unknown
  setLocalWatchList(list: unknown): unknown
}

/** Register storage / external-file / notice handlers shared by Electron main and the Web server. */
export function registerStorageRpc(register: RpcRegister, host: StorageRpcHost): void {
  register('storage:info', () => ({
    root: currentRoot(),
    defaultRoot: defaultRoot(),
    isDefault: !loadGlobal().root,
    rootRisk: dataRootRiskOf(currentRoot()),
    cwd: process.cwd(),
    homedir: os.homedir(),
  }))
  register('storage:setRoot', (dir?: unknown) => setRoot(dir))
  register('storage:pickRoot', () => pickRoot())
  register('storage:list', (rel: unknown) => listDir(rel))
  register('storage:read', (rel: unknown) => readText(rel))
  register('storage:write', (rel: unknown, content: unknown) => writeText(rel, content))
  register('storage:writeImage', (rel: unknown, dataUrl: unknown) => writeImage(rel, dataUrl))
  register('storage:readImage', (rel: unknown) => readImage(rel))
  register('storage:writeBinary', (rel: unknown, dataUrl: unknown) => writeBinary(rel, dataUrl))
  register('storage:readBinary', (rel: unknown) => readBinary(rel))
  register('storage:move', (from: unknown, to: unknown) => movePath(from, to))
  register('storage:copy', (from: unknown, to: unknown) => copyPath(from, to))
  register('storage:remove', (rel: unknown) => removePath(rel))
  register('storage:mkdir', (rel: unknown) => mkdirPath(rel))
  register('storage:reveal', (rel: unknown) => host.revealStorage(rel))
  register('storage:readYaml', (rel: unknown) => readYaml(rel))
  register('storage:writeYaml', (rel: unknown, data: unknown) => writeYaml(rel, data))
  register('storage:readSession', () => readSession())
  register('storage:writeSession', (data: unknown) => writeSession(data))
  register('storage:flush', (items: unknown) => flushSync(items))
  register('ws:watch', (dirs: unknown) => setWsWatchList(dirs))

  // Local state of remote announcements (machine-bound global setting).
  register('notice:get', () => noticeSettings())
  register('notice:set', (patch: unknown) =>
    setNoticeSettings((patch ?? {}) as Partial<NoticeSettings>),
  )

  // External files: absolute paths, same allowlists and size caps on desktop and Web.
  register('local:read', (p: unknown) => readLocal(p))
  register('local:readMedia', (p: unknown) => readLocalMedia(p))
  register('local:readBytes', (p: unknown) => readLocalBytes(p))
  register('local:write', (p: unknown, content: unknown) => writeLocal(p, content))
  register('local:writeBytes', (p: unknown, bytes: unknown) => writeLocalBytes(p, bytes))
  register('local:readAttach', (p: unknown) => readAttach(p))
  register('local:reveal', (p: unknown) => host.revealLocal(p))
  register('local:ensureVimConfig', () => ensureVimConfig())
  register('local:pick', () => host.pickLocal())
  register('local:pickAttach', () => host.pickAttach())
  register('local:watch', (list: unknown) => host.setLocalWatchList(list))
}