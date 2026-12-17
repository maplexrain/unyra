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
import { registerServerRpc } from './registry'

/** Register base.files / base.process RPC methods (same names as the Electron IPC channels). */
export function registerBaseRpc(): void {
  registerServerRpc('base:files:read', (p: unknown, opts?: unknown) => baseFileRead(p, opts as never))
  registerServerRpc('base:files:write', (p: unknown, content: unknown, opts?: unknown) =>
    baseFileWrite(p, content, opts as never),
  )
  registerServerRpc('base:files:edit', (p: unknown, opts?: unknown) => baseFileEdit(p, opts as never))
  registerServerRpc('base:files:list', (p: unknown, opts?: unknown) => baseFileList(p, opts as never))
  registerServerRpc('base:files:stat', (p: unknown, opts?: unknown) => baseFileStat(p, opts as never))
  registerServerRpc('base:files:mkdir', (p: unknown) => baseFileMkdir(p))
  registerServerRpc('base:files:copy', (from: unknown, to: unknown, opts?: unknown) =>
    baseFileCopy(from, to, opts as never),
  )
  registerServerRpc('base:files:move', (from: unknown, to: unknown) => baseFileMove(from, to))
  registerServerRpc('base:files:delete', (p: unknown) => baseFileDelete(p))

  registerServerRpc('base:process:create', (opts: unknown) => baseProcessCreate(opts as never))
  registerServerRpc('base:process:start', (id: unknown) => baseProcessStart(String(id ?? '')))
  registerServerRpc('base:process:status', (id: unknown) => baseProcessStatus(String(id ?? '')))
  registerServerRpc('base:process:output', (id: unknown, opts?: unknown) => baseProcessOutput(String(id ?? ''), opts as never))
  registerServerRpc('base:process:wait', (id: unknown, opts?: unknown) => baseProcessWait(String(id ?? ''), opts as never))
  registerServerRpc('base:process:run', (opts: unknown) => baseProcessRun(opts as never))
  registerServerRpc('base:process:stop', (id: unknown, opts?: unknown) => baseProcessStop(String(id ?? ''), opts as never))
  registerServerRpc('base:process:list', () => baseProcessList())
  registerServerRpc('base:process:get', (id: unknown) => baseProcessGet(String(id ?? '')))
  registerServerRpc('base:process:delete', (id: unknown) => baseProcessDelete(String(id ?? '')))
}