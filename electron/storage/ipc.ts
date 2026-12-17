/**
 * Registers storage submodule handlers onto the unified Electron RPC ingress.
 * Shared business handlers live in backend/rpc/storage; this file only wires Electron-native dialogs,
 * watchers and shell integration plus desktop-only settings/cache channels.
 */
import { rpcMain } from '../rpc/main'
import { registerElectronRpc } from '../rpc/bridge'
import { ipcMain } from 'electron'
import { pickAttach } from './attach'
import { revealPath } from './files'
import { flushSync } from './flush'
import { pickLocal, revealLocal, setLocalWatchList } from './local'
import { clearNoticeImageCache, getCachedNoticeImage, saveCachedNoticeImage } from './noticeCache'
import { closeBehavior, setCloseBehavior } from './settings'
import { registerStorageRpc } from '../../backend/rpc/storage'

export function registerStorageIpc(): void {
  registerStorageRpc(registerElectronRpc, {
    revealStorage: (rel) => revealPath(rel),
    revealLocal: (p) => revealLocal(p),
    pickLocal: () => pickLocal(),
    pickAttach: () => pickAttach(),
    setLocalWatchList: (list) => setLocalWatchList(list),
  })

  rpcMain.handle('shell:getCloseBehavior', () => closeBehavior())
  rpcMain.handle('shell:setCloseBehavior', (_e, value: unknown) => setCloseBehavior(value))

  rpcMain.handle('notice:getCachedImage', (_e, url: unknown) => getCachedNoticeImage(url))
  rpcMain.handle('notice:cacheImage', (_e, url: unknown, dataUrl: unknown) => saveCachedNoticeImage(url, dataUrl))
  rpcMain.handle('notice:clearImageCache', () => clearNoticeImageCache())

  // Synchronous version: the last write batch before page unload (see flushSync note)
  ipcMain.on('storage:flush', (event, items: unknown) => {
    event.returnValue = flushSync(items)
  })
}