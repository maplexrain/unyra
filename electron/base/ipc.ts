/** Register main-process IPC channels for base.files.* / base.process.* / MCP / project fs. */
import { rpcMain } from '../rpc/main'
import { registerElectronRpc } from '../rpc/bridge'
import { BrowserWindow, dialog } from 'electron'
import { t } from '../i18n'
import { cleanupAllProcesses, onProcessExit, onProcessOutput } from './process'
import { registerBaseRpc } from '../../backend/rpc/base'

function broadcastFileChanged(filePath: string, action: 'write' | 'edit' | 'delete', content?: string) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('base:files:changed', { path: filePath, action, content })
    }
  }
}

export function registerBaseIpc(): void {
  registerBaseRpc(registerElectronRpc, { onFileChanged: broadcastFileChanged })

  // base.process.* realtime events
  onProcessOutput((processId, text, stream) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('base:process:data', { process_id: processId, text, stream })
      }
    }
  })

  onProcessExit((processId, exitCode, signal) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('base:process:exit', { process_id: processId, exitCode, signal })
      }
    }
  })

  // Project-path picker dialog: let the user choose a real path in the system directory picker
  rpcMain.handle('project:pickDirectory', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? undefined
    const { canceled, filePaths } = await dialog.showOpenDialog(win!, {
      title: t('Choose the project folder to send to Super Tutor'),
      properties: ['openDirectory', 'createDirectory'],
    })
    if (canceled || !filePaths?.length) return { canceled: true, path: null }
    return { canceled: false, path: filePaths[0] }
  })
}

export { cleanupAllProcesses }