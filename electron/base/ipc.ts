/**
 * 注册 base.files.* 与 base.process.* 的主进程 IPC 通道。
 */
import { BrowserWindow, dialog, ipcMain } from 'electron'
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

  // base.files.* 通道
  ipcMain.handle('base:files:read', (_e, p: unknown, opts: unknown) =>
    baseFileRead(p, opts as { encoding?: 'utf8' | 'base64' | 'binary'; maxBytes?: number }),
  )
  ipcMain.handle('base:files:write', async (_e, p: unknown, content: unknown, opts: unknown) => {
    const res = await baseFileWrite(p, content, opts as { encoding?: 'utf8' | 'base64'; overwrite?: boolean })
    if (res.ok) {
      broadcastFileChanged(String(p ?? ''), 'write', typeof content === 'string' ? content : undefined)
    }
    return res
  })
  ipcMain.handle('base:files:edit', async (_e, p: unknown, opts: unknown) => {
    const res = await baseFileEdit(p, opts as { replace?: { target: string; replacement: string; all?: boolean }; content?: string; start?: number; end?: number })
    if (res.ok) {
      broadcastFileChanged(String(p ?? ''), 'edit')
    }
    return res
  })
  ipcMain.handle('base:files:list', (_e, p: unknown, opts?: unknown) => baseFileList(p, opts as { trusted?: boolean }))
  ipcMain.handle('base:files:stat', (_e, p: unknown, opts?: unknown) => baseFileStat(p, opts as { trusted?: boolean }))
  ipcMain.handle('base:files:mkdir', (_e, p: unknown) => baseFileMkdir(p))
  ipcMain.handle('base:files:copy', (_e, from: unknown, to: unknown, opts: unknown) =>
    baseFileCopy(from, to, opts as { overwrite?: boolean }),
  )
  ipcMain.handle('base:files:move', (_e, from: unknown, to: unknown) => baseFileMove(from, to))
  ipcMain.handle('base:files:delete', async (_e, p: unknown) => {
    const res = await baseFileDelete(p)
    if (res.ok) {
      broadcastFileChanged(String(p ?? ''), 'delete')
    }
    return res
  })

  // base.process.* 通道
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

  ipcMain.handle('base:process:create', (_e, opts: unknown) =>
    baseProcessCreate(opts as BaseProcessCreateOpts),
  )
  ipcMain.handle('base:process:start', (_e, id: unknown) => baseProcessStart(String(id ?? '')))
  ipcMain.handle('base:process:status', (_e, id: unknown) => baseProcessStatus(String(id ?? '')))
  ipcMain.handle('base:process:output', (_e, id: unknown, opts: unknown) =>
    baseProcessOutput(String(id ?? ''), opts as { offset?: number; reset?: boolean }),
  )
  ipcMain.handle('base:process:stop', (_e, id: unknown, opts: unknown) =>
    baseProcessStop(String(id ?? ''), opts as { timeoutMs?: number; force?: boolean }),
  )
  ipcMain.handle('base:process:list', () => baseProcessList())
  ipcMain.handle('base:process:get', (_e, id: unknown) => baseProcessGet(String(id ?? '')))
  ipcMain.handle('base:process:wait', (_e, id: unknown, opts: unknown) =>
    baseProcessWait(String(id ?? ''), opts as BaseProcessWaitOpts),
  )
  ipcMain.handle('base:process:run', (_e, opts: unknown) =>
    baseProcessRun(opts as BaseProcessRunOpts),
  )
  ipcMain.handle('base:process:delete', (_e, id: unknown) => baseProcessDelete(String(id ?? '')))

  // MCP 客户端通道（stdio 子进程 / Streamable HTTP）：
  // 渲染进程只递 config + 方法与参数，连接复用与 JSON-RPC 都在主进程里发生
  ipcMain.handle('base:mcp:call', (_e, req: unknown) => mcpCall(req as McpCallRequest))

  // 项目节点路径的文件操作（声明即授权，见 electron/base/projectFiles 与 learn/projects）
  ipcMain.handle('project:fs', (_e, req: unknown) => projectFsRun(req))

  // 项目路径的选择对话框：让用户从系统目录选择器里挑一条真实路径，省得手敲
  // （createDirectory 属性 = macOS 上允许在对话框里新建文件夹）。取消回 { canceled: true }。
  ipcMain.handle('project:pickDirectory', async () => {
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
