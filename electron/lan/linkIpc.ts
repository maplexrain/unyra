import { BrowserWindow } from 'electron'
import { rpcMain } from '../rpc/main'
import { linkServer } from './linkServer'
import { rendererChatProvider, resolveLinkChatResponse } from './linkChatBridge'
import type { LinkChatResponse, LinkPairingStartResult, LinkServerStatus } from '../../shared/link'

function broadcastLinkStatus(status: LinkServerStatus): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      try {
        win.webContents.send('link:status-changed', status)
      } catch {}
    }
  }
}

export function registerLinkIpc(): void {
  linkServer.onStatusChange(broadcastLinkStatus)
  linkServer.setChatProvider(rendererChatProvider)

  rpcMain.handle('link:status', () => linkServer.getStatus())
  rpcMain.handle('link:search', () => linkServer.searchDevices())
  rpcMain.handle('link:start-pairing', (_event, deviceId: string): LinkPairingStartResult =>
    linkServer.startPairing(String(deviceId ?? '')),
  )
  rpcMain.handle('link:cancel-pairing', (_event, sessionId?: string) => linkServer.cancelPairing(sessionId))
  rpcMain.handle('link:unpair', (_event, deviceId: string) => linkServer.unpairDevice(String(deviceId ?? '')))
  rpcMain.handle('link:start-server', async () => await linkServer.start())
  rpcMain.handle('link:chat-response', (_event, res: LinkChatResponse) => resolveLinkChatResponse(res))
}