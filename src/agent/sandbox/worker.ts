
/**
 * Sandbox executor (E5): defaults to Worker + blob URL, api calls are forwarded back to the host verbatim.
 *
 * The three channels share one `sandboxRuntime` source: real Worker (here), in-process direct
 * call (execute's fallback branch), and standalone script. The `ui.dom` host facade lives in this
 * file too — there is one method table only; do not copy another elsewhere.
 */
import { domOp } from '../../lib/docDom'
import { SANDBOX_SOURCE } from '../sandboxWorker'
import type { SandboxReply, SandboxRequest } from './types'

/* ---------- Run the sandbox for real ---------- */

/** Default executor: spawn a Worker and forward api calls back to the host */
export function runInWorker(req: SandboxRequest): Promise<SandboxReply> {
  return new Promise((resolve) => {
    if (req.signal?.aborted) {
      resolve({ ok: false, error: 'Sandbox execution aborted' })
      return
    }
    let worker: Worker
    /*
     * The blob URL must be revoked on close: it pins the whole sandbox source into the document's
     * URL table; leaving it leaks one copy per run (a few KB each, hundreds of runs an hour under
     * heavy use). Revoke after terminate — the Worker is already up, so revoking then does not
     * affect it.
     */
    let url = ''
    try {
      url = URL.createObjectURL(new Blob([SANDBOX_SOURCE], { type: 'text/javascript' }))
      worker = new Worker(url)
    } catch (err) {
      if (url) URL.revokeObjectURL(url)
      resolve({ ok: false, error: 'Sandbox failed to start: ' + (err instanceof Error ? err.message : String(err)) })
      return
    }
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let keepAlive: ReturnType<typeof setInterval> | null = null
    let pendingOps = 0
    let abortHandler: (() => void) | null = null
    const finish = (reply: SandboxReply) => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      if (keepAlive) clearInterval(keepAlive)
      if (abortHandler) req.signal?.removeEventListener('abort', abortHandler)
      worker.terminate()
      URL.revokeObjectURL(url)
      resolve(reply)
    }
    abortHandler = () => finish({ ok: false, error: 'Sandbox execution aborted' })
    req.signal?.addEventListener('abort', abortHandler, { once: true })
    if (req.signal?.aborted) {
      abortHandler()
      return
    }
    /**
     * Timeout means '**no api activity for this long continuously**', not 'total runtime this
     * long': the host renews the life each time it receives a call or returns a result; the Worker
     * side stays in sync via heartbeat (see sandboxRuntime). The old total-duration cutoff killed
     * a legal multi-hop run of a dozen hops (each a millisecond-level doc read/write); and
     * ask / wait calls that 'wait for the user' must wait indefinitely — while a call is pending,
     * heartbeat continues; a truly stuck pure computation (no api call at all) still gets terminated
     * at the deadline.
     */
    const arm = () => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(
        () => finish({ ok: false, error: 'Sandbox timeout (' + req.timeoutMs + ' ms without progress); execution interrupted' }),
        req.timeoutMs + 1500,
      )
    }
    arm()
    // While a call is pending, send a heartbeat to the Worker every 3s (so it renews its own timeout) and renew our own life
    keepAlive = setInterval(() => {
      if (pendingOps > 0) {
        worker.postMessage({ kind: 'heartbeat' })
        arm()
      }
    }, 3000)
    worker.onerror = (ev) => finish({ ok: false, error: 'Sandbox error: ' + (ev.message || 'unknown error') })
    worker.onmessage = (ev: MessageEvent) => {
      if (settled) return
      const msg = ev.data as {
        kind?: string
        id?: number
        name?: string
        args?: unknown[]
        ok?: boolean
        value?: unknown
        error?: string
        ms?: number
      }
      if (msg.kind === 'call' && typeof msg.id === 'number') {
        pendingOps++
        req
          .callApi(msg.name ?? '', msg.args ?? [])
          .then((value) => {
            pendingOps--
            if (settled) return
            arm()
            worker.postMessage({ kind: 'reply', id: msg.id, ok: true, value })
          })
          .catch((err: unknown) => {
            pendingOps--
            if (settled) return
            arm()
            worker.postMessage({
              kind: 'reply',
              id: msg.id,
              ok: false,
              message: err instanceof Error ? err.message : String(err),
            })
          })
        return
      }
      if (msg.kind === 'done') {
        finish(msg.ok ? { ok: true, value: msg.value, ms: msg.ms ?? 0 } : { ok: false, error: msg.error ?? 'Sandbox execution failed' })
      }
    }
    worker.postMessage({
      kind: 'run',
      body: req.body,
      timeoutMs: req.timeoutMs,
      apiNames: req.apiNames,
      rootHelp: req.rootHelp,
    })
  })
}

/**
 * Host facade for ui.dom: every method on root becomes one domOp call.
 * The Worker channel (two-step session/op) and the in-process direct channel share this method table.
 */
export function makeDomFacade(root: Element): Record<string, (...args: unknown[]) => unknown> {
  const call = (op: string) => (...args: unknown[]) => domOp(root, op, args)
  return {
    exists: call('exists'),
    count: call('count'),
    query: call('query'),
    text: call('text'),
    // attr's third argument is the property name: signature is attr(sel, name, i?), aligned with domOp's (sel, i, name)
    attr: (sel: unknown, name: unknown, i?: unknown) => domOp(root, 'attr', [sel, i ?? 0, name]),
    html: call('html'),
    rect: call('rect'),
    click: call('click'),
  }
}
