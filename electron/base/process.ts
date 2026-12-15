/**
 * Basic process management service (base.process.*).
 *
 * Core design:
 * 1. A process task starts in pending state by default (does not run); start must explicitly trigger
 *    launch;
 * 2. Captures stdout and stderr for incremental reading;
 * 3. Strictly bound to the app lifecycle: any termination event — app exit, power loss, window close,
 *    crash — triggers cascading cleanup; no orphan process survives.
 */
import { spawn, type ChildProcess, execSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { currentRoot } from '../storage'
import type {
  BaseProcessCreateOpts,
  BaseProcessCreateResult,
  BaseProcessDeleteResult,
  BaseProcessGetResult,
  BaseProcessInfo,
  BaseProcessListResult,
  BaseProcessOutputResult,
  BaseProcessRunOpts,
  BaseProcessRunResult,
  BaseProcessStartResult,
  BaseProcessStatusResult,
  BaseProcessStopResult,
  BaseProcessWaitOpts,
  BaseProcessWaitResult,
} from '../../shared/ipc'

interface ProcessWaiter {
  resolve: (res: BaseProcessWaitResult) => void
  timer?: NodeJS.Timeout
  matchText?: string
}

interface ManagedProcess {
  process_id: string
  command: string
  args: string[]
  cwd: string
  env: Record<string, string>
  child: ChildProcess | null
  pid?: number
  running: boolean
  exited: boolean
  exitCode: number | null
  signal: string | null
  startTime?: number
  exitTime?: number
  stdout: string
  stderr: string
  readOffset: number
  waiters: ProcessWaiter[]
}

const processes = new Map<string, ManagedProcess>()

type ProcessOutputListener = (processId: string, text: string, stream: 'stdout' | 'stderr') => void
type ProcessExitListener = (processId: string, exitCode: number | null, signal: string | null) => void

const outputListeners = new Set<ProcessOutputListener>()
const exitListeners = new Set<ProcessExitListener>()

export function onProcessOutput(listener: ProcessOutputListener): () => void {
  outputListeners.add(listener)
  return () => outputListeners.delete(listener)
}

export function onProcessExit(listener: ProcessExitListener): () => void {
  exitListeners.add(listener)
  return () => exitListeners.delete(listener)
}


/**
 * Kill the process and its child tree (cross-platform orphan prevention).
 */
function killProcessTree(pid: number, signal: 'SIGTERM' | 'SIGKILL' = 'SIGKILL'): void {
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' })
    } else {
      // POSIX: kill process group if possible
      try {
        process.kill(-pid, signal)
      } catch {
        process.kill(pid, signal)
      }
    }
  } catch {
    // The process may have exited on its own; ignore the error
  }
}

/**
 * Cascading cleanup of all running active processes.
 */
export function cleanupAllProcesses(): void {
  for (const proc of processes.values()) {
    if (proc.running && proc.pid) {
      try {
        killProcessTree(proc.pid, 'SIGKILL')
      } catch {
        // ignore
      }
      proc.running = false
      proc.exited = true
      proc.signal = 'SIGKILL'
      proc.exitTime = Date.now()
    }
  }
}

// Bind the Node process exit hook to guarantee process-level cascading cleanup
process.once('exit', cleanupAllProcesses)
process.once('SIGINT', cleanupAllProcesses)
process.once('SIGTERM', cleanupAllProcesses)

function toProcessInfo(p: ManagedProcess): BaseProcessInfo {
  return {
    process_id: p.process_id,
    command: p.command,
    args: p.args,
    cwd: p.cwd,
    running: p.running,
    exited: p.exited,
    exitCode: p.exitCode,
    signal: p.signal,
    pid: p.pid,
    startTime: p.startTime,
    exitTime: p.exitTime,
  }
}

/**
 * base.process.create: create a process task; define executable, arguments, working directory, and
 * environment variables. Does not run by default.
 */
export async function baseProcessCreate(opts: BaseProcessCreateOpts): Promise<BaseProcessCreateResult> {
  const command = String(opts?.command || '').trim()
  if (!command) {
    return { ok: false, error: '执行程序 command 不能为空' }
  }

  const rawCwd = opts?.cwd ? String(opts.cwd).trim() : currentRoot()
  // The permission layer was removed wholesale (user requested full open file read/write on 2026-12-02): absolute paths as-is, relative paths resolved against the current user root
  const finalCwdRaw = path.isAbsolute(rawCwd) ? path.resolve(rawCwd) : path.resolve(currentRoot(), rawCwd)
  let finalCwd = finalCwdRaw
  if (!existsSync(finalCwd)) {
    // Smart tolerance: agents often miss the /workspace/ layer when assembling paths (e.g. writing docs/target/node/subproject without workspace)
    let detectedWorkspacePath: string | null = null
    const parts = finalCwd.split(path.sep)
    const docsIdx = parts.findIndex((p) => p.toLowerCase() === 'docs')
    if (docsIdx >= 0 && !parts.some((p) => p.toLowerCase() === 'workspace')) {
      if (parts.length >= docsIdx + 3) {
        const candidateParts = [
          ...parts.slice(0, docsIdx + 3),
          'workspace',
          ...parts.slice(docsIdx + 3),
        ]
        const candidate = candidateParts.join(path.sep)
        if (existsSync(candidate)) {
          detectedWorkspacePath = candidate
        }
      }
    }

    if (detectedWorkspacePath) {
      finalCwd = detectedWorkspacePath
    } else {
      return {
        ok: false,
        error:
          `工作目录不存在：${finalCwd}。\n` +
          '【提示】目标节点的工作区在磁盘上带有 /workspace/ 层级（如 .../docs/<目标>/<节点>/workspace/<子路径>）。' +
          '建议先用 api.pathlist() 拿到 workspace 的绝对路径目录，再在其中定位子路径。',
      }
    }
  }

  try {
    const st = statSync(finalCwd)
    if (!st.isDirectory()) {
      return { ok: false, error: `工作目录不是一个有效目录：${finalCwd}` }
    }
  } catch (err) {
    return { ok: false, error: `无法访问工作目录：${err instanceof Error ? err.message : String(err)}` }
  }

  const id = `proc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  const args = Array.isArray(opts?.args) ? opts.args.map(String) : []
  const env = opts?.env && typeof opts.env === 'object' ? { ...opts.env } : {}

  const managed: ManagedProcess = {
    process_id: id,
    command,
    args,
    cwd: finalCwd,
    env,
    child: null,
    running: false,
    exited: false,
    exitCode: null,
    signal: null,
    stdout: '',
    stderr: '',
    readOffset: 0,
    waiters: [],
  }

  processes.set(id, managed)
  return { ok: true, process_id: id, command, args, cwd: finalCwd }
}

/**
 * base.process.start: start the created task; returns process_id and pid.
 */
function createStreamDecoder() {
  const utf8Decoder = new StringDecoder('utf8')
  let gbkDecoder: TextDecoder | null = null

  return (chunk: Buffer): string => {
    const utf8Text = utf8Decoder.write(chunk)
    if (utf8Text.includes('\uFFFD')) {
      try {
        if (!gbkDecoder) {
          gbkDecoder = new TextDecoder('gbk')
        }
        const gbkText = gbkDecoder.decode(chunk, { stream: true })
        if (!gbkText.includes('\uFFFD') || gbkText.length > utf8Text.length) {
          return gbkText
        }
      } catch {}
    }
    return utf8Text
  }
}

export async function baseProcessStart(processId: string): Promise<BaseProcessStartResult> {
  const proc = processes.get(processId)
  if (!proc) {
    return { ok: false, error: `找不到进程任务：${processId}` }
  }
  if (proc.running) {
    return { ok: false, error: `进程任务 ${processId} 已处于运行中状态` }
  }
  if (proc.exited) {
    return { ok: false, error: `进程任务 ${processId} 已执行完毕并退出，不能重复启动` }
  }

  try {
    // Process arguments: strip any leftover outer single quotes (Linux argument habit), so native Windows processes do not receive illegal single-quote wrapping
    const sanitizedArgs = proc.args.map((arg) => {
      if (typeof arg === 'string' && arg.startsWith("'") && arg.endsWith("'") && arg.length >= 2) {
        return arg.slice(1, -1)
      }
      return arg
    })

    const isWindows = process.platform === 'win32'
    const ext = path.extname(proc.command).toLowerCase()
    const isBatchScript = ext === '.cmd' || ext === '.bat'
    // On Windows, common frontend CLI tools such as npm/npx/yarn/pnpm/tsc/vite are actually .cmd batch scripts in PATH,
    // without an explicit extension, the underlying CreateProcessW cannot find the executable and throws spawn ENOENT; must be launched through the shell
    const isCliBatch = isWindows && !ext && /^(npm|npx|yarn|pnpm|tsc|vite)$/i.test(proc.command)
    const needsShell = isWindows && (isBatchScript || isCliBatch)

    const child = spawn(proc.command, sanitizedArgs, {
      cwd: proc.cwd,
      env: { ...process.env, ...proc.env },
      shell: needsShell,
    })

    proc.child = child
    proc.pid = child.pid
    proc.running = true
    proc.startTime = Date.now()

    const notifyWaiters = (trigger: 'exit' | 'match') => {
      if (!proc.waiters.length) return
      const snapshot: BaseProcessWaitResult = {
        ok: true,
        process_id: proc.process_id,
        exited: proc.exited,
        exitCode: proc.exitCode,
        signal: proc.signal,
        stdout: proc.stdout,
        stderr: proc.stderr,
        durationMs: (proc.exitTime || Date.now()) - (proc.startTime || Date.now()),
        matched: trigger === 'match',
      }
      if (trigger === 'exit') {
        const list = [...proc.waiters]
        proc.waiters = []
        for (const w of list) {
          if (w.timer) clearTimeout(w.timer)
          w.resolve(snapshot)
        }
      } else {
        proc.waiters = proc.waiters.filter((w) => {
          if (w.matchText && (proc.stdout.includes(w.matchText) || proc.stderr.includes(w.matchText))) {
            if (w.timer) clearTimeout(w.timer)
            w.resolve({ ...snapshot, matched: true })
            return false
          }
          return true
        })
      }
    }

    const decodeStdout = createStreamDecoder()
    const decodeStderr = createStreamDecoder()

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = decodeStdout(chunk)
      proc.stdout += text
      notifyWaiters('match')
      outputListeners.forEach((l) => l(proc.process_id, text, 'stdout'))
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = decodeStderr(chunk)
      proc.stderr += text
      notifyWaiters('match')
      outputListeners.forEach((l) => l(proc.process_id, text, 'stderr'))
    })

    child.on('error', (err) => {
      const text = `\n[spawn error] ${err.message}`
      proc.stderr += text
      proc.running = false
      proc.exited = true
      proc.exitTime = Date.now()
      notifyWaiters('exit')
      outputListeners.forEach((l) => l(proc.process_id, text, 'stderr'))
      exitListeners.forEach((l) => l(proc.process_id, 1, 'error'))
    })

    child.on('close', (code, signal) => {
      proc.running = false
      proc.exited = true
      proc.exitCode = code
      proc.signal = signal
      proc.exitTime = Date.now()
      notifyWaiters('exit')
      exitListeners.forEach((l) => l(proc.process_id, code, signal))
    })

    return { ok: true, process_id: processId, pid: child.pid || 0 }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * base.process.status: query whether the process is running or exited, plus exit code and signal.
 */
export async function baseProcessStatus(processId: string): Promise<BaseProcessStatusResult> {
  const proc = processes.get(processId)
  if (!proc) {
    return { ok: false, error: `找不到进程任务：${processId}` }
  }
  return { ok: true, status: toProcessInfo(proc) }
}

/**
 * base.process.output: read stdout and stderr; supports incremental reading.
 */
export async function baseProcessOutput(
  processId: string,
  opts?: { offset?: number; reset?: boolean },
): Promise<BaseProcessOutputResult> {
  const proc = processes.get(processId)
  if (!proc) {
    return { ok: false, error: `找不到进程任务：${processId}` }
  }

  const combined = proc.stdout + (proc.stderr ? `\n[STDERR]\n${proc.stderr}` : '')
  const offset = opts?.reset ? 0 : typeof opts?.offset === 'number' ? Math.max(0, opts.offset) : proc.readOffset

  const slicedStdout = proc.stdout.slice(Math.min(offset, proc.stdout.length))
  const slicedStderr = proc.stderr.slice(Math.min(offset, proc.stderr.length))
  const slicedText = combined.slice(Math.min(offset, combined.length))

  const nextOffset = combined.length
  proc.readOffset = nextOffset

  return {
    ok: true,
    stdout: slicedStdout,
    stderr: slicedStderr,
    text: slicedText,
    offset,
    next_offset: nextOffset,
  }
}

/**
 * base.process.stop: request process termination; supports forced kill after timeout.
 */
export async function baseProcessStop(
  processId: string,
  opts?: { timeoutMs?: number; force?: boolean },
): Promise<BaseProcessStopResult> {
  const proc = processes.get(processId)
  if (!proc) {
    return { ok: false, error: `找不到进程任务：${processId}` }
  }

  if (!proc.running || !proc.pid) {
    return { ok: true, process_id: processId, stopped: false, message: '进程未在运行或已提前退出' }
  }

  const pid = proc.pid
  const timeoutMs = opts?.timeoutMs ?? 3000

  if (opts?.force) {
    killProcessTree(pid, 'SIGKILL')
    proc.running = false
    proc.exited = true
    proc.exitTime = Date.now()
    return { ok: true, process_id: processId, stopped: true }
  }

  // First request graceful interrupt
  try {
    proc.child?.kill('SIGTERM')
  } catch {
    // ignore
  }

  // Force kill after timeout
  await new Promise<void>((resolve) => {
    let waited = 0
    const interval = setInterval(() => {
      waited += 200
      if (!proc.running || waited >= timeoutMs) {
        clearInterval(interval)
        if (proc.running) {
          killProcessTree(pid, 'SIGKILL')
          proc.running = false
          proc.exited = true
          proc.exitTime = Date.now()
        }
        resolve()
      }
    }, 200)
  })

  return { ok: true, process_id: processId, stopped: true }
}

/**
 * base.process.list: list processes the current agent may access.
 */
export async function baseProcessList(): Promise<BaseProcessListResult> {
  const list = [...processes.values()].map(toProcessInfo)
  return { ok: true, processes: list }
}

/**
 * base.process.get: fetch process details by process_id.
 */
export async function baseProcessGet(processId: string): Promise<BaseProcessGetResult> {
  const proc = processes.get(processId)
  if (!proc) {
    return { ok: false, error: `找不到进程任务：${processId}` }
  }
  return { ok: true, process: toProcessInfo(proc) }
}

/**
 * base.process.delete: destroy and remove the record of a finished or running process (force kill if
 * running).
 */
export async function baseProcessDelete(processId: string): Promise<BaseProcessDeleteResult> {
  const proc = processes.get(processId)
  if (!proc) {
    return { ok: false, error: `找不到进程任务：${processId}` }
  }
  if (proc.running && proc.pid) {
    killProcessTree(proc.pid, 'SIGKILL')
    proc.running = false
    proc.exited = true
    proc.signal = 'SIGKILL'
    proc.exitTime = Date.now()
  }
  processes.delete(processId)
  return { ok: true, process_id: processId, deleted: true }
}

/**
 * base.process.wait: event-driven wait for the process to finish or output a specific ready marker;
 * wakes in milliseconds, no blind sleep polling.
 */
export async function baseProcessWait(
  processId: string,
  opts?: BaseProcessWaitOpts,
): Promise<BaseProcessWaitResult> {
  const proc = processes.get(processId)
  if (!proc) {
    return { ok: false, error: `找不到进程任务：${processId}` }
  }

  // 1. If the process already exited, return the current completed state directly in milliseconds
  if (proc.exited) {
    return {
      ok: true,
      process_id: proc.process_id,
      exited: true,
      exitCode: proc.exitCode,
      signal: proc.signal,
      stdout: proc.stdout,
      stderr: proc.stderr,
      durationMs: (proc.exitTime || Date.now()) - (proc.startTime || Date.now()),
    }
  }

  // 2. If matchText is configured and current output already satisfies the condition, return immediately
  const match = opts?.matchText?.trim()
  if (match && (proc.stdout.includes(match) || proc.stderr.includes(match))) {
    return {
      ok: true,
      process_id: proc.process_id,
      exited: false,
      exitCode: null,
      signal: null,
      stdout: proc.stdout,
      stderr: proc.stderr,
      durationMs: Date.now() - (proc.startTime || Date.now()),
      matched: true,
    }
  }

  // 3. Suspend on the event-driven wait Promise
  return new Promise<BaseProcessWaitResult>((resolve) => {
    const timeoutMs = typeof opts?.timeoutMs === 'number' ? opts.timeoutMs : 60000
    let timer: NodeJS.Timeout | undefined

    const waiter: ProcessWaiter = {
      resolve,
      matchText: match,
    }

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        proc.waiters = proc.waiters.filter((w) => w !== waiter)
        resolve({
          ok: true,
          process_id: proc.process_id,
          exited: proc.exited,
          exitCode: proc.exitCode,
          signal: proc.signal,
          stdout: proc.stdout,
          stderr: proc.stderr,
          durationMs: Date.now() - (proc.startTime || Date.now()),
          timedOut: true,
        })
      }, timeoutMs)
      waiter.timer = timer
    }

    proc.waiters.push(waiter)
  })
}

/**
 * base.process.run: one-shot controlled task run (create -> start -> wait for completion -> collect
 * output -> auto cleanup).
 */
export async function baseProcessRun(opts: BaseProcessRunOpts): Promise<BaseProcessRunResult> {
  const createRes = await baseProcessCreate({
    command: opts.command,
    args: opts.args,
    cwd: opts.cwd,
    env: opts.env,
    trusted: opts.trusted,
  })
  if (!createRes.ok) {
    return {
      ok: false,
      exitCode: null,
      signal: null,
      stdout: '',
      stderr: '',
      durationMs: 0,
      error: createRes.error,
    }
  }

  const pid = createRes.process_id
  const startRes = await baseProcessStart(pid)
  if (!startRes.ok) {
    await baseProcessDelete(pid)
    return {
      ok: false,
      process_id: pid,
      exitCode: null,
      signal: null,
      stdout: '',
      stderr: '',
      durationMs: 0,
      error: startRes.error,
    }
  }

  const waitRes = await baseProcessWait(pid, { timeoutMs: opts.timeoutMs ?? 60000 })
  const cleanup = opts.cleanup !== false
  if (cleanup) {
    await baseProcessDelete(pid)
  }

  if (!waitRes.ok) {
    return {
      ok: false,
      process_id: pid,
      exitCode: null,
      signal: null,
      stdout: '',
      stderr: '',
      durationMs: 0,
      error: waitRes.error,
    }
  }

  const isSuccess = waitRes.exited && waitRes.exitCode === 0 && !waitRes.timedOut
  return {
    ok: isSuccess,
    process_id: pid,
    exitCode: waitRes.exitCode,
    signal: waitRes.signal,
    stdout: waitRes.stdout,
    stderr: waitRes.stderr,
    durationMs: waitRes.durationMs,
    timedOut: waitRes.timedOut,
  }
}
