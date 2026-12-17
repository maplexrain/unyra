import { rpcMain } from '../rpc/main'
import { BrowserWindow, shell } from 'electron'
import { lanServer } from './server'
import type { LanRequestFileOptions } from '../../shared/lan'

function broadcastToWindows(channel: string, ...args: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      try {
        win.webContents.send(channel, ...args)
      } catch {}
    }
  }
}

/** Register IPC handlers and broadcasts for LAN interconnection transport */
export function registerLanIpc(): void {
  // Watch server status changes and broadcast to all windows
  lanServer.onStatusChange((status) => {
    broadcastToWindows('lan:status-changed', status)
  })

  // Watch for new file uploads
  lanServer.onFileReceived((file) => {
    broadcastToWindows('lan:file-received', file)
  })

  // Watch for device changes
  lanServer.onDeviceChange((devices) => {
    broadcastToWindows('lan:devices-changed', devices)
  })

  rpcMain.handle('lan:start', async (_event, port?: number) => {
    return await lanServer.start(port)
  })

  rpcMain.handle('lan:stop', async () => {
    return await lanServer.stop()
  })

  rpcMain.handle('lan:status', () => {
    return lanServer.getStatus()
  })

  rpcMain.handle('lan:select-ip', (_event, ip: string) => {
    return lanServer.setSelectedIp(ip)
  })

  rpcMain.handle('lan:get-qr', async (_event, ip?: string) => {
    return await lanServer.getQrDataUrl(ip)
  })

  rpcMain.handle('lan:request-file', async (_event, options?: LanRequestFileOptions) => {
    return await lanServer.requestDeviceFile(options)
  })

  rpcMain.handle('lan:cancel-requests', (_event, reason?: string) => {
    lanServer.cancelPendingRequests(reason)
  })

  rpcMain.handle('lan:open-file', async (_event, filePath: string) => {
    if (typeof filePath === 'string' && filePath) {
      await shell.openPath(filePath)
    }
  })

  rpcMain.handle('lan:show-in-folder', (_event, filePath: string) => {
    if (typeof filePath === 'string' && filePath) {
      shell.showItemInFolder(filePath)
    }
  })
}
