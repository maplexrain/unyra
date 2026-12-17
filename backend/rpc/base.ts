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
} from '../../electron/base/files'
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
} from '../../electron/base/process'
import { mcpCall } from '../../electron/base/mcp'
import { projectFsRun } from '../../electron/base/projectFiles'
import type {
  BaseProcessCreateOpts,
  BaseProcessRunOpts,
  BaseProcessWaitOpts,
  McpCallRequest,
} from '../../shared/ipc'
import type { RpcRegister } from './types'

export interface BaseRpcHost {
  onFileChanged?(filePath: string, action: 'write' | 'edit' | 'delete', content?: string): void
}

/** Register base.files / base.process / base.mcp / project.fs handlers shared by both hosts. */
export function registerBaseRpc(register: RpcRegister, host: BaseRpcHost = {}): void {
  register('base:files:read', (p: unknown, opts?: unknown) =>
    baseFileRead(p, opts as { encoding?: 'utf8' | 'base64' | 'binary'; maxBytes?: number }),
  )
  register('base:files:write', async (p: unknown, content: unknown, opts?: unknown) => {
    const res = await baseFileWrite(p, content, opts as { encoding?: 'utf8' | 'base64'; overwrite?: boolean })
    if (res.ok) {
      host.onFileChanged?.(String(p ?? ''), 'write', typeof content === 'string' ? content : undefined)
    }
    return res
  })
  register('base:files:edit', async (p: unknown, opts?: unknown) => {
    const res = await baseFileEdit(
      p,
      opts as {
        replace?: { target: string; replacement: string; all?: boolean }
        content?: string
        start?: number
        end?: number
      },
    )
    if (res.ok) host.onFileChanged?.(String(p ?? ''), 'edit')
    return res
  })
  register('base:files:list', (p: unknown, opts?: unknown) =>
    baseFileList(p, opts as { trusted?: boolean }),
  )
  register('base:files:stat', (p: unknown, opts?: unknown) =>
    baseFileStat(p, opts as { trusted?: boolean }),
  )
  register('base:files:mkdir', (p: unknown) => baseFileMkdir(p))
  register('base:files:copy', (from: unknown, to: unknown, opts?: unknown) =>
    baseFileCopy(from, to, opts as { overwrite?: boolean }),
  )
  register('base:files:move', (from: unknown, to: unknown) => baseFileMove(from, to))
  register('base:files:delete', async (p: unknown) => {
    const res = await baseFileDelete(p)
    if (res.ok) host.onFileChanged?.(String(p ?? ''), 'delete')
    return res
  })

  register('base:process:create', (opts: unknown) => baseProcessCreate(opts as BaseProcessCreateOpts))
  register('base:process:start', (id: unknown) => baseProcessStart(String(id ?? '')))
  register('base:process:status', (id: unknown) => baseProcessStatus(String(id ?? '')))
  register('base:process:output', (id: unknown, opts?: unknown) =>
    baseProcessOutput(String(id ?? ''), opts as { offset?: number; reset?: boolean }),
  )
  register('base:process:stop', (id: unknown, opts?: unknown) =>
    baseProcessStop(String(id ?? ''), opts as { timeoutMs?: number; force?: boolean }),
  )
  register('base:process:list', () => baseProcessList())
  register('base:process:get', (id: unknown) => baseProcessGet(String(id ?? '')))
  register('base:process:wait', (id: unknown, opts?: unknown) =>
    baseProcessWait(String(id ?? ''), opts as BaseProcessWaitOpts),
  )
  register('base:process:run', (opts: unknown) => baseProcessRun(opts as BaseProcessRunOpts))
  register('base:process:delete', (id: unknown) => baseProcessDelete(String(id ?? '')))

  register('base:mcp:call', (req: unknown) => mcpCall(req as McpCallRequest))
  register('project:fs', (req: unknown) => projectFsRun(req))
}