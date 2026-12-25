/**
 * terminalRunner: manages the underlying native integrated terminal system process
 * lifecycle and schedules live streaming output.
 *
 * Core mechanisms:
 * 1. Cross-platform argument construction: package args and env vars correctly for
 *    powershell, cmd, bash (FORCE_COLOR=1, PYTHONUNBUFFERED=1, UTF-8 code page);
 * 2. Millisecond duplex streaming output: listen to the main process onData events,
 *    clean ANSI per chunk and push to the terminal stream buffer live;
 * 3. Strong PID binding and tree-level interrupt: capture the real underlying PID,
 *    support sending a task-tree kill signal on Ctrl+C to interrupt immediately;
 * 4. Exit-state watch and fallback cleanup: listen to onExit and heartbeat polling;
 *    after process exit release task resources automatically and return prompt control;
 * 5. Cross-platform encoding guard: inject CP65001 and UTF-8 I/O encoding, eliminating
 *    Chinese mojibake.
 */

import { cleanTerminalText } from './ansi'
import { t } from '../../i18n'
import type { ShellKind } from '../../learn/types/tabs'

export interface ProcessRunnerBridge {
  create: (opts: any) => Promise<any>
  start: (id: string) => Promise<any>
  status: (id: string) => Promise<any>
  output?: (id: string, opts?: any) => Promise<any>
  stop: (id: string, opts?: any) => Promise<any>
  delete: (id: string) => Promise<any>
  onData?: (cb: (payload: { process_id: string; text: string; stream: 'stdout' | 'stderr' }) => void) => () => void
  onExit?: (cb: (payload: { process_id: string; exitCode: number | null; signal: string | null }) => void) => () => void
}

export function getNativeProcess(): ProcessRunnerBridge | null {
  const win = (typeof window !== 'undefined' ? window : globalThis) as unknown as {
    unyraNative?: { process?: ProcessRunnerBridge }
    mojiNative?: { process?: ProcessRunnerBridge }
  }
  return win?.unyraNative?.process ?? win?.mojiNative?.process ?? null
}

export function getNativeFiles(): any {
  const win = (typeof window !== 'undefined' ? window : globalThis) as unknown as {
    unyraNative?: { files?: any; base?: { files?: any } }
    mojiNative?: { files?: any; base?: { files?: any } }
  }
  return win?.unyraNative?.files ?? win?.unyraNative?.base?.files ?? win?.mojiNative?.files ?? null
}

export function buildProcessArgs(shell: ShellKind, cmd: string): { command: string; args: string[] } {
  const trimmed = cmd.trim()
  if (shell === 'cmd') {
    return {
      command: 'cmd.exe',
      args: ['/d', '/s', '/c', `chcp 65001 >nul && ${trimmed}`],
    }
  }
  if (shell === 'bash') {
    return {
      command: 'bash',
      args: ['-c', trimmed],
    }
  }
  // Default PowerShell: force the current console I/O streams and code page to UTF-8
  const utf8Setup =
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new(); [Console]::InputEncoding = [System.Text.UTF8Encoding]::new(); $OutputEncoding = [System.Text.UTF8Encoding]::new(); chcp 65001 >$null; '
  return {
    command: 'powershell.exe',
    args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `${utf8Setup}${trimmed}`],
  }
}

/**
 * Merge incremental terminal output and append to the existing row list.
 * If the last line has not broken, merge into it; cap the max cached rows to prevent
 * memory overflow.
 */
export function appendTerminalOutput(prevLines: string[], rawChunk: string): string[] {
  const cleaned = cleanTerminalText(rawChunk)
  if (!cleaned) return prevLines

  const maxLines = 3000
  const lines = prevLines.length > maxLines ? prevLines.slice(prevLines.length - 2000) : [...prevLines]

  if (lines.length === 0) {
    return [cleaned]
  }

  const lastIdx = lines.length - 1
  const lastLine = lines[lastIdx]

  // If the last line does not end with a newline, append it to the new content
  if (!lastLine.endsWith('\n')) {
    lines[lastIdx] = lastLine + cleaned
  } else {
    lines.push(cleaned)
  }

  return lines
}

export interface StreamingExecutionHandle {
  processId: string
  abort: () => Promise<void>
}

export interface RunStreamingCommandParams {
  shell: ShellKind
  cmd: string
  cwd: string
  onData: (chunk: string) => void
  onExit: (exitCode: number | null, signal: string | null) => void
  onError: (err: string) => void
}

/**
 * Launch a native command and connect live streaming output
 */
export async function startStreamingCommand(
  params: RunStreamingCommandParams,
): Promise<StreamingExecutionHandle | null> {
  const np = getNativeProcess()
  if (!np || !np.create || !np.start) {
    params.onError(t('[Web demo mode] native terminal system-process execution requires the Electron desktop environment.'))
    return null
  }

  const { command, args } = buildProcessArgs(params.shell, params.cmd)

  try {
    const createRes = await np.create({
      command,
      args,
      cwd: params.cwd || undefined,
      timeoutMs: 3600000, // Allow resident for 1 hour; the user decides when to interrupt with Ctrl+C
      trusted: true,
      env: {
        FORCE_COLOR: '1',
        COLORTERM: 'truecolor',
        TERM: 'xterm-256color',
        PYTHONUNBUFFERED: '1',
        PYTHONIOENCODING: 'utf-8',
        LANG: 'zh_CN.UTF-8',
        LC_ALL: 'zh_CN.UTF-8',
      },
    })

    if (!createRes?.ok || !createRes.process_id) {
      params.onError(createRes?.error || t('Failed to create subprocess task'))
      return null
    }

    const processId: string = createRes.process_id
    let isTerminated = false

    // Resource cleaner
    const cleanup = () => {
      if (isTerminated) return
      isTerminated = true
      if (unsubData) unsubData()
      if (unsubExit) unsubExit()
      if (pollTimer) clearInterval(pollTimer)
      void np.delete(processId).catch(() => {})
    }

    // 1. Subscribe to live streaming stdout / stderr output
    const unsubData = np.onData?.((payload) => {
      if (payload.process_id === processId && payload.text) {
        params.onData(payload.text)
      }
    })

    // 2. Subscribe to exit events
    const unsubExit = np.onExit?.((payload) => {
      if (payload.process_id === processId) {
        cleanup()
        params.onExit(payload.exitCode, payload.signal)
      }
    })

    // 3. Heartbeat fallback polling (check every 400ms for abnormal interrupt or exit, in case IPC events are lost)
    const pollTimer = setInterval(async () => {
      if (isTerminated) return
      try {
        const st = await np.status(processId)
        if (st?.status?.exited) {
          cleanup()
          params.onExit(st.status.exitCode ?? 0, st.status.signal ?? null)
        }
      } catch {
        cleanup()
        params.onExit(null, null)
      }
    }, 400)

    // 4. Launch the process
    const startRes = await np.start(processId)
    if (!startRes?.ok) {
      cleanup()
      params.onError(startRes?.error || t('Failed to start process'))
      return null
    }

    return {
      processId,
      abort: async () => {
        try {
          await np.stop(processId, { force: true })
        } finally {
          cleanup()
        }
      },
    }
  } catch (err) {
    params.onError(err instanceof Error ? err.message : String(err))
    return null
  }
}
