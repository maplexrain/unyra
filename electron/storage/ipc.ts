/**
 * Registers the storage submodule handlers onto the same-named IPC channels (channel names unchanged).
 * Registration order matches the original; channel names pair with the shapes exposed in preload
 * (see electron/preload.ts).
 */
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
  ipcMain.handle('storage:info', () => ({
    root: currentRoot(),
    defaultRoot: defaultRoot(),
    isDefault: !loadGlobal().root,
    rootRisk: dataRootRiskOf(currentRoot()),
    cwd: process.cwd(),
    homedir: os.homedir(),
  }))

  ipcMain.handle('storage:setRoot', (_e, dir: unknown) => setRoot(dir))

  // Close behavior: read by the main process when intercepting close (see attachCloseGuard in main.ts),
  // read/written by the renderer's settings panel and close-prompt dialog
  ipcMain.handle('shell:getCloseBehavior', () => closeBehavior())
  ipcMain.handle('shell:setCloseBehavior', (_e, value: unknown) => setCloseBehavior(value))

  ipcMain.handle('storage:pickRoot', () => pickRoot())

  // Local state of remote announcements (whether to auto-popup, version at last popup, which ids were read).
  // Same machine-bound global setting class as close behavior; stored in the same global.yaml (see settings.ts)
  ipcMain.handle('notice:get', () => noticeSettings())
  ipcMain.handle('notice:set', (_e, patch: unknown) => setNoticeSettings((patch ?? {}) as Partial<NoticeSettings>))
  ipcMain.handle('notice:getCachedImage', (_e, url: unknown) => getCachedNoticeImage(url))
  ipcMain.handle('notice:cacheImage', (_e, url: unknown, dataUrl: unknown) => saveCachedNoticeImage(url, dataUrl))
  ipcMain.handle('notice:clearImageCache', () => clearNoticeImageCache())

  ipcMain.handle('storage:list', (_e, rel: unknown) => listDir(rel))
  ipcMain.handle('storage:read', (_e, rel: unknown) => readText(rel))
  ipcMain.handle('storage:write', (_e, rel: unknown, content: unknown) => writeText(rel, content))
  // Images go through a separate channel: the text channel is utf-8 and cannot carry binary (see writeImage note)
  ipcMain.handle('storage:writeImage', (_e, rel: unknown, dataUrl: unknown) => writeImage(rel, dataUrl))
  ipcMain.handle('storage:readImage', (_e, rel: unknown) => readImage(rel))
  // Resource library: arbitrary-extension binary, separate from the image channel (see writeBinary note)
  ipcMain.handle('storage:writeBinary', (_e, rel: unknown, dataUrl: unknown) => writeBinary(rel, dataUrl))
  ipcMain.handle('storage:readBinary', (_e, rel: unknown) => readBinary(rel))
  // On rename, move the whole directory so the old directory's recursive delete does not take library binaries with it (see movePath)
  ipcMain.handle('storage:move', (_e, from: unknown, to: unknown) => movePath(from, to))
  ipcMain.handle('storage:copy', (_e, from: unknown, to: unknown) => copyPath(from, to))
  ipcMain.handle('storage:remove', (_e, rel: unknown) => removePath(rel))
  // New workspace directory (real mkdir; see mkdirPath)
  ipcMain.handle('storage:mkdir', (_e, rel: unknown) => mkdirPath(rel))
  ipcMain.handle('storage:reveal', (_e, rel: unknown) => revealPath(rel))
  ipcMain.handle('storage:readYaml', (_e, rel: unknown) => readYaml(rel))
  ipcMain.handle('storage:writeYaml', (_e, rel: unknown, data: unknown) => writeYaml(rel, data))

  // External files: those dragged in to browse (absolute paths; see the note above)
  ipcMain.handle('local:read', (_e, p: unknown) => readLocal(p))
  ipcMain.handle('local:readMedia', (_e, p: unknown) => readLocalMedia(p))
  /** Raw bytes of any extension (file copy when creating a node): still absolute path + real file only */
  ipcMain.handle('local:readBytes', (_e, p: unknown) => readLocalBytes(p))
  ipcMain.handle('local:write', (_e, p: unknown, content: unknown) => writeLocal(p, content))
  // DOCX save: raw ZIP bytes, cannot go through the utf-8 text channel above
  ipcMain.handle('local:writeBytes', (_e, p: unknown, bytes: unknown) => writeLocalBytes(p, bytes))
  ipcMain.handle('local:reveal', (_e, p: unknown) => revealLocal(p))
  ipcMain.handle('local:ensureVimConfig', () => ensureVimConfig())
  ipcMain.handle('local:pick', () => pickLocal())
  // External-file change watch: the renderer pushes the "paths with open tabs" list; changes are pushed back via local:changed
  ipcMain.handle('local:watch', (_e, list: unknown) => setLocalWatchList(list))
  // Workspace directory change watch: the renderer pushes the "expanded directories" list; changes pushed back via ws:changed
  // (same diff rules as local:watch; see the note in electron/storage/ws)
  ipcMain.handle('ws:watch', (_e, list: unknown) => setWsWatchList(list))
  // Attachments: any extension; content read and handed straight to the renderer (see readAttach note)
  ipcMain.handle('local:pickAttach', () => pickAttach())
  ipcMain.handle('local:readAttach', (_e, p: unknown) => readAttach(p))

  ipcMain.handle('storage:readSession', () => readSession())
  ipcMain.handle('storage:writeSession', (_e, data: unknown) => writeSession(data))

  // Synchronous version: the last write batch before page unload (see flushSync note)
  ipcMain.on('storage:flush', (event, items: unknown) => {
    event.returnValue = flushSync(items)
  })
}
