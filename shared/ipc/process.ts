/**
 * This file owns the IPC contract for the **base.process (process management)** channel group:
 * creation parameters, process info, and create/start/status/output/stop/delete/list/detail results
 * (see electron/base/process.ts).
 *
 * It was split out of shared/ipc.ts by channel group. Shapes are unchanged and everything is
 * re-exported verbatim through the shared/ipc.ts facade, so callers keep their import paths.
 */

export interface BaseProcessCreateOpts {
  command: string
  args?: string[]
  cwd?: string
  env?: Record<string, string>
  trusted?: boolean
}

export interface BaseProcessInfo {
  process_id: string
  command: string
  args: string[]
  cwd: string
  running: boolean
  exited: boolean
  exitCode: number | null
  signal: string | null
  pid?: number
  startTime?: number
  exitTime?: number
}

export type BaseProcessCreateResult =
  | { ok: true; process_id: string; command: string; args: string[]; cwd: string }
  | { ok: false; error: string }

export type BaseProcessStartResult =
  | { ok: true; process_id: string; pid: number }
  | { ok: false; error: string }

export type BaseProcessStatusResult =
  | { ok: true; status: BaseProcessInfo }
  | { ok: false; error: string }

export type BaseProcessOutputResult =
  | { ok: true; stdout: string; stderr: string; text: string; offset: number; next_offset: number }
  | { ok: false; error: string }

export type BaseProcessStopResult =
  | { ok: true; process_id: string; stopped: boolean; message?: string }
  | { ok: false; error: string }

export type BaseProcessDeleteResult =
  | { ok: true; process_id: string; deleted: boolean; message?: string }
  | { ok: false; error: string }

export type BaseProcessListResult =
  | { ok: true; processes: BaseProcessInfo[] }
  | { ok: false; error: string }

export type BaseProcessGetResult =
  | { ok: true; process: BaseProcessInfo }
  | { ok: false; error: string }

export interface BaseProcessWaitOpts {
  /** Maximum wait in ms, default 60000 (<= 0 means unlimited) */
  timeoutMs?: number
  /** Readiness text (for long-running services): return as soon as stdout/stderr contains it, leaving the process running */
  matchText?: string
}

export type BaseProcessWaitResult =
  | {
      ok: true
      process_id: string
      exited: boolean
      exitCode: number | null
      signal: string | null
      stdout: string
      stderr: string
      durationMs: number
      matched?: boolean
      timedOut?: boolean
    }
  | { ok: false; error: string }

export interface BaseProcessRunOpts {
  command: string
  args?: string[]
  cwd?: string
  env?: Record<string, string>
  /** Maximum run time in ms, default 60000 */
  timeoutMs?: number
  /** Whether to delete/clean the task record after it finishes, default true */
  cleanup?: boolean
  trusted?: boolean
}

export type BaseProcessRunResult =
  | {
      ok: boolean
      process_id?: string
      exitCode: number | null
      signal: string | null
      stdout: string
      stderr: string
      durationMs: number
      timedOut?: boolean
      error?: string
    }


