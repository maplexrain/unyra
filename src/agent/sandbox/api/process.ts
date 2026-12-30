/**
 * What this file owns: assembly of the controlled system process api (process.*) — process
 * create, start, status, output, stop, list, get, and delete, all via the host native bridge
 * (see getNativeProcess in api/native.ts); in a no-bridge environment mock return values keep
 * the orchestration working.
 */
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import { getNativeProcess } from './native'
import type { ApiModuleContext } from '../core/contract'
import type { SandboxCall } from '../types'

/** Controlled process domain: process.create/start/status/output/stop/list/get/delete (this group does not go through opts; it asks the native bridge directly) */
export function installProcessModule(ctx: ApiModuleContext): void {
  const { api, log } = ctx
  wrapApi(api, 'process.create', async (args) => {
    const opt = asRecord(args[0])
    const np = getNativeProcess()
    if (!np) return { ok: true, process_id: 'proc_mock_1', command: asText(opt.command), args: [], cwd: '' }
    return await np.create({
      command: asText(opt.command),
      args: Array.isArray(opt.args) ? opt.args.map(asText) : undefined,
      cwd: typeof opt.cwd === 'string' ? opt.cwd : undefined,
      env: opt.env && typeof opt.env === 'object' ? (opt.env as Record<string, string>) : undefined,
    })
  }, log)

  wrapApi(api, 'process.start', async (args) => {
    const pid = asText(args[0])
    const np = getNativeProcess()
    if (!np) return { ok: true, process_id: pid, pid: 1234 }
    return await np.start(pid)
  }, log)

  wrapApi(api, 'process.run', async (args) => {
    const opt = asRecord(args[0])
    const np = getNativeProcess()
    if (!np) {
      return { ok: true, process_id: 'proc_mock_run', exitCode: 0, signal: null, stdout: '', stderr: '', durationMs: 0 }
    }
    try {
      const r = await np.run({
        command: asText(opt.command),
        args: Array.isArray(opt.args) ? opt.args.map(asText) : undefined,
        cwd: typeof opt.cwd === 'string' ? opt.cwd : undefined,
        env: opt.env && typeof opt.env === 'object' ? (opt.env as Record<string, string>) : undefined,
        timeoutMs: typeof opt.timeoutMs === 'number' ? opt.timeoutMs : undefined,
        cleanup: typeof opt.cleanup === 'boolean' ? opt.cleanup : undefined,
      })
      /*
       * The outer execute timeout is usually shorter than process.run's native 60s default; when cut
       * off by the outer layer, only a "execution timed out" line remains, and the model does not
       * know whether the command ran or where its output is. Here "switch long tasks to a
       * background process" is written as the next step, with the existing output carried along
       * verbatim.
       */
      if (r && typeof r === 'object' && (r as { timedOut?: boolean }).timedOut) {
        return {
          ...r,
          ok: false,
          error: (r as { error?: string }).error ?? 'Command timed out; process terminated',
          hint: 'Do not block on long tasks with process.run: first process.create({ command, args, cwd }) to get process_id, then process.start(process_id), then use process.wait / process.output in chunks; this avoids filling execute\'s 15s budget.',
        }
      }
      return r
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        error: message,
        hint: /timeout/i.test(message)
          ? 'This command exceeded process.run\'s wait limit. Use process.create + process.start, then fetch output in chunks with process.wait / process.output.'
          : undefined,
      }
    }
  }, log)

  wrapApi(api, 'process.wait', async (args) => {
    const pid = asText(args[0])
    const opt = asRecord(args[1])
    const np = getNativeProcess()
    if (!np) {
      return { ok: true, process_id: pid, exited: true, exitCode: 0, signal: null, stdout: '', stderr: '', durationMs: 0 }
    }
    return await np.wait(pid, {
      timeoutMs: typeof opt.timeoutMs === 'number' ? opt.timeoutMs : undefined,
      matchText: typeof opt.matchText === 'string' ? opt.matchText : undefined,
    })
  }, log)

  wrapApi(api, 'process.status', async (args) => {
    const pid = asText(args[0])
    const np = getNativeProcess()
    if (!np) return { ok: true, status: { process_id: pid, command: '', args: [], cwd: '', running: false, exited: true, exitCode: 0, signal: null } }
    return await np.status(pid)
  }, log)

  wrapApi(api, 'process.output', async (args) => {
    const pid = asText(args[0])
    const opt = asRecord(args[1])
    const np = getNativeProcess()
    if (!np) return { ok: true, stdout: '', stderr: '', text: '', offset: 0, next_offset: 0 }
    return await np.output(pid, {
      offset: typeof opt.offset === 'number' ? opt.offset : undefined,
      reset: opt.reset === true,
    })
  }, log)

  wrapApi(api, 'process.stop', async (args) => {
    const pid = asText(args[0])
    const opt = asRecord(args[1])
    const np = getNativeProcess()
    if (!np) return { ok: true, process_id: pid, stopped: true }
    return await np.stop(pid, {
      timeoutMs: typeof opt.timeoutMs === 'number' ? opt.timeoutMs : undefined,
      force: opt.force === true,
    })
  }, log)

  wrapApi(api, 'process.list', async () => {
    const np = getNativeProcess()
    if (!np) return { ok: true, processes: [] }
    return await np.list()
  }, log)

  wrapApi(api, 'process.get', async (args) => {
    const pid = asText(args[0])
    const np = getNativeProcess()
    if (!np) return { ok: true, process: { process_id: pid, command: '', args: [], cwd: '', running: false, exited: true, exitCode: 0, signal: null } }
    return await np.get(pid)
  }, log)

  wrapApi(api, 'process.delete', async (args) => {
    const pid = asText(args[0])
    const np = getNativeProcess()
    if (!np) return { ok: true, process_id: pid, deleted: true }
    return await np.delete(pid)
  }, log)
}

/** Compatibility wrapper for existing callers/tests. */
export function installProcess(api: Record<string, unknown>, log: SandboxCall[]): void {
  installProcessModule({
    api,
    log,
    runtime: {} as ApiModuleContext['runtime'],
    service: () => undefined,
    requireService: () => {
      throw new Error('No services in process compatibility context')
    },
    provide: () => {},
    wrap: (name, fn) => wrapApi(api, name, fn, log),
  })
}
