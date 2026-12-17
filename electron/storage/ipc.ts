/**
 * Registers the storage submodule handlers onto the same-named IPC channels (channel names unchanged).
 * Registration order matches the original; channel names pair with the shapes exposed in preload
 * (see electron/preload.ts).
 */
import { rpcMain } from '../rpc/main'
import { ipcMain } from 'electron'
import os from 'node:os'
import { pickAttach, readAttach } from './attach'
import { readBinary, readImage, writeBinary, writeImage } from './binary'
import {
  copyPath,
  listDir,
  mkdirPath,
  movePath,
  readSession,
  readText,
  readYaml,
  removePath,
  revealPath,
  writeSession,
  writeText,
  writeYaml,
} from './files'
import { flushSync } from './flush'
import { pickLocal, readLocal, readLocalBytes, readLocalMedia, revealLocal, setLocalWatchList, writeLocal, writeLocalBytes, ensureVimConfig } from './local'
import { setWsWatchList } from './ws'
import { clearNoticeImageCache, getCachedNoticeImage, saveCachedNoticeImage } from './noticeCache'
import { closeBehavior, currentRoot, dataRootRiskOf, defaultRoot, loadGlobal, noticeSettings, pickRoot, setCloseBehavior, setNoticeSettings, setRoot } from './settings'
import type { NoticeSettings } from '../../shared/ipc'

/* ---------- IPC registration ---------- */

export function registerStorageIpc(): void {
  rpcMain.handle('storage:info', () => ({
    root: currentRoot(),
    defaultRoot: defaultRoot(),
    isDefault: !loadGlobal().root,
    rootRisk: dataRootRiskOf(currentRoot()),
    cwd: process.cwd(),
    homedir: os.homedir(),
  }))

  rpcMain.handle('storage:setRoot', (_e, dir: unknown) => setRoot(dir))

  // Close behavior: read by the main process when intercepting close (see attachCloseGuard in main.ts),
  // read/written by the renderer's settings panel and close-prompt dialog
  rpcMain.handle('shell:getCloseBehavior', () => closeBehavior())
  rpcMain.handle('shell:setCloseBehavior', (_e, value: unknown) => setCloseBehavior(value))

  rpcMain.handle('storage:pickRoot', () => pickRoot())

  // Local state of remote announcements (whether to auto-popup, version at last popup, which ids were read).
  // Same machine-bound global setting class as close behavior; stored in the same global.yaml (see settings.ts)
  rpcMain.handle('notice:get', () => noticeSettings())
  rpcMain.handle('notice:set', (_e, patch: unknown) => setNoticeSettings((patch ?? {}) as Partial<NoticeSettings>))
  rpcMain.handle('notice:getCachedImage', (_e, url: unknown) => getCachedNoticeImage(url))
  rpcMain.handle('notice:cacheImage', (_e, url: unknown, dataUrl: unknown) => saveCachedNoticeImage(url, dataUrl))
  rpcMain.handle('notice:clearImageCache', () => clearNoticeImageCache())

  rpcMain.handle('storage:list', (_e, rel: unknown) => listDir(rel))
  rpcMain.handle('storage:read', (_e, rel: unknown) => readText(rel))
  rpcMain.handle('storage:write', (_e, rel: unknown, content: unknown) => writeText(rel, content))
  // Images go through a separate channel: the text channel is utf-8 and cannot carry binary (see writeImage note)
  rpcMain.handle('storage:writeImage', (_e, rel: unknown, dataUrl: unknown) => writeImage(rel, dataUrl))
  rpcMain.handle('storage:readImage', (_e, rel: unknown) => readImage(rel))
  // Resource library: arbitrary-extension binary, separate from the image channel (see writeBinary note)
  rpcMain.handle('storage:writeBinary', (_e, rel: unknown, dataUrl: unknown) => writeBinary(rel, dataUrl))
  rpcMain.handle('storage:readBinary', (_e, rel: unknown) => readBinary(rel))
  // On rename, move the whole directory so the old directory's recursive delete does not take library binaries with it (see movePath)
  rpcMain.handle('storage:move', (_e, from: unknown, to: unknown) => movePath(from, to))
  rpcMain.handle('storage:copy', (_e, from: unknown, to: unknown) => copyPath(from, to))
  rpcMain.handle('storage:remove', (_e, rel: unknown) => removePath(rel))
  // New workspace directory (real mkdir; see mkdirPath)
  rpcMain.handle('storage:mkdir', (_e, rel: unknown) => mkdirPath(rel))
  rpcMain.handle('storage:reveal', (_e, rel: unknown) => revealPath(rel))
  rpcMain.handle('storage:readYaml', (_e, rel: unknown) => readYaml(rel))
  rpcMain.handle('storage:writeYaml', (_e, rel: unknown, data: unknown) => writeYaml(rel, data))

  // External files: those dragged in to browse (absolute paths; see the note above)
  rpcMain.handle('local:read', (_e, p: unknown) => readLocal(p))
  rpcMain.handle('local:readMedia', (_e, p: unknown) => readLocalMedia(p))
  /** Raw bytes of any extension (file copy when creating a node): still absolute path + real file only */
  rpcMain.handle('local:readBytes', (_e, p: unknown) => readLocalBytes(p))
  rpcMain.handle('local:write', (_e, p: unknown, content: unknown) => writeLocal(p, content))
  // DOCX save: raw ZIP bytes, cannot go through the utf-8 text channel above
  rpcMain.handle('local:writeBytes', (_e, p: unknown, bytes: unknown) => writeLocalBytes(p, bytes))
  rpcMain.handle('local:reveal', (_e, p: unknown) => revealLocal(p))
  rpcMain.handle('local:ensureVimConfig', () => ensureVimConfig())
  rpcMain.handle('local:pick', () => pickLocal())
  // External-file change watch: the renderer pushes the "paths with open tabs" list; changes are pushed back via local:changed
  rpcMain.handle('local:watch', (_e, list: unknown) => setLocalWatchList(list))
  // Workspace directory change watch: the renderer pushes the "expanded directories" list; changes pushed back via ws:changed
  // (same diff rules as local:watch; see the note in electron/storage/ws)
  rpcMain.handle('ws:watch', (_e, list: unknown) => setWsWatchList(list))
  // Attachments: any extension; content read and handed straight to the renderer (see readAttach note)
  rpcMain.handle('local:pickAttach', () => pickAttach())
  rpcMain.handle('local:readAttach', (_e, p: unknown) => readAttach(p))

  rpcMain.handle('storage:readSession', () => readSession())
  rpcMain.handle('storage:writeSession', (_e, data: unknown) => writeSession(data))

  // Synchronous version: the last write batch before page unload (see flushSync note)
  ipcMain.on('storage:flush', (event, items: unknown) => {
    event.returnValue = flushSync(items)
  })
}
