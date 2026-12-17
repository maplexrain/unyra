/** Register main-process IPC channels for base.files.* and base.process.*. */
import { rpcMain } from '../rpc/main'
import { BrowserWindow, dialog } from 'electron'
import {
  baseFileCopy,
  baseFileDelete,
  baseFileEdit,
  baseFileList,
  baseFileMkdir,
  baseFileMove,
  baseFileRead,
  baseFileStat,
  baseFileWrite,
} from './files'
import {
  baseProcessCreate,
  baseProcessDelete,
  baseProcessGet,
  baseProcessList,
  baseProcessOutput,
  baseProcessRun,
  baseProcessStart,
  baseProcessStatus,
  baseProcessStop,
  baseProcessWait,
  cleanupAllProcesses,
  onProcessOutput,
  onProcessExit,
} from './process'
import { projectFsRun } from './projectFiles'
import { mcpCall } from './mcp'
import type {
  BaseProcessCreateOpts,
  BaseProcessRunOpts,
  BaseProcessWaitOpts,
  McpCallRequest,
} from '../../shared/ipc'

function broadcastFileChanged(filePath: string, action: 'write' | 'edit' | 'delete', content?: string) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('base:files:changed', { path: filePath, action, content })
    }
  }
}

export function registerBaseIpc(): void {

  // base.files.* channels
  rpcMain.handle('base:files:read', (_e, p: unknown, opts: unknown) =>
    baseFileRead(p, opts as { encoding?: 'utf8' | 'base64' | 'binary'; maxBytes?: number }),
  )
  rpcMain.handle('base:files:write', async (_e, p: unknown, content: unknown, opts: unknown) => {
    const res = await baseFileWrite(p, content, opts as { encoding?: 'utf8' | 'base64'; overwrite?: boolean })
    if (res.ok) {
      broadcastFileChanged(String(p ?? ''), 'write', typeof content === 'string' ? content : undefined)
    }
    return res
  })
  rpcMain.handle('base:files:edit', async (_e, p: unknown, opts: unknown) => {
    const res = await baseFileEdit(p, opts as { replace?: { target: string; replacement: string; all?: boolean }; content?: string; start?: number; end?: number })
    if (res.ok) {
      broadcastFileChanged(String(p ?? ''), 'edit')
    }
    return res
  })
  rpcMain.handle('base:files:list', (_e, p: unknown, opts?: unknown) => baseFileList(p, opts as { trusted?: boolean }))
  rpcMain.handle('base:files:stat', (_e, p: unknown, opts?: unknown) => baseFileStat(p, opts as { trusted?: boolean }))
  rpcMain.handle('base:files:mkdir', (_e, p: unknown) => baseFileMkdir(p))
  rpcMain.handle('base:files:copy', (_e, from: unknown, to: unknown, opts: unknown) =>
    baseFileCopy(from, to, opts as { overwrite?: boolean }),
  )
  rpcMain.handle('base:files:move', (_e, from: unknown, to: unknown) => baseFileMove(from, to))
  rpcMain.handle('base:files:delete', async (_e, p: unknown) => {
    const res = await baseFileDelete(p)
    if (res.ok) {
      broadcastFileChanged(String(p ?? ''), 'delete')
    }
    return res
  })

  // base.process.* channels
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

  rpcMain.handle('base:process:create', (_e, opts: unknown) =>
    baseProcessCreate(opts as BaseProcessCreateOpts),
  )
  rpcMain.handle('base:process:start', (_e, id: unknown) => baseProcessStart(String(id ?? '')))
  rpcMain.handle('base:process:status', (_e, id: unknown) => baseProcessStatus(String(id ?? '')))
  rpcMain.handle('base:process:output', (_e, id: unknown, opts: unknown) =>
    baseProcessOutput(String(id ?? ''), opts as { offset?: number; reset?: boolean }),
  )
  rpcMain.handle('base:process:stop', (_e, id: unknown, opts: unknown) =>
    baseProcessStop(String(id ?? ''), opts as { timeoutMs?: number; force?: boolean }),
  )
  rpcMain.handle('base:process:list', () => baseProcessList())
  rpcMain.handle('base:process:get', (_e, id: unknown) => baseProcessGet(String(id ?? '')))
  rpcMain.handle('base:process:wait', (_e, id: unknown, opts: unknown) =>
    baseProcessWait(String(id ?? ''), opts as BaseProcessWaitOpts),
  )
  rpcMain.handle('base:process:run', (_e, opts: unknown) =>
    baseProcessRun(opts as BaseProcessRunOpts),
  )
  rpcMain.handle('base:process:delete', (_e, id: unknown) => baseProcessDelete(String(id ?? '')))

  // MCP client channels (stdio child process / Streamable HTTP):
  // The renderer only passes config + method and args; connection reuse and JSON-RPC happen in the main process
  rpcMain.handle('base:mcp:call', (_e, req: unknown) => mcpCall(req as McpCallRequest))

  // File operations on project node paths (declaration = authorization; see electron/base/projectFiles and learn/projects)
  rpcMain.handle('project:fs', (_e, req: unknown) => projectFsRun(req))

  // Project-path picker dialog: let the user choose a real path in the system directory picker instead of typing it
  // (createDirectory attribute = allow creating folders in the dialog on macOS). Cancel returns { canceled: true }.
  rpcMain.handle('project:pickDirectory', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? undefined
    const { canceled, filePaths } = await dialog.showOpenDialog(win!, {
      title: '选择要交给超级导师的项目目录',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (canceled || !filePaths?.length) return { canceled: true, path: null }
    return { canceled: false, path: filePaths[0] }
  })
}

export { cleanupAllProcesses }
