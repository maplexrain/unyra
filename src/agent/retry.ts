/**
 * What this file owns: after one AI request fails, "whether to resend, and how long to wait
 * before resending".
 *
 * Why a separate file: these two are pure criteria (input is just an error object / an index),
 * yet they are the only two switches in the whole thing — get one wrong and users wait five
 * rounds for nothing, on the other side a mere network blip is treated as a definitive
 * failure. The runtime (agent/runtime) only acts on them.
 *
 * The retry budget is **per hop** (one hop = one request, together with the group of tool
 * calls it brings). Why not per round: a round may run dozens of hops; per round the first few
 * hops spend the budget, and a later identical blip errors out directly, whereas "the same hop
 * failing six times in a row" basically means this line is truly down right now.
 */
import { AiRequestError } from '../ai/types'

/** Max retries per request (excluding the first attempt) */
export const MAX_REQUEST_RETRIES = 5

/** Backoff base and cap: 800 → 1600 → 3200 → 4000 → 4000, five steps totaling about 13.6 seconds */
const RETRY_BASE_MS = 800
const RETRY_CAP_MS = 4000

/**
 * Is this error worth one resend?
 *
 * Order is "declare dead first, then let through":
 * 1. Among the 4xx status codes the server **explicitly stated**, only timeout (408), conflict
 *    (409), too early (425), and rate limit (429) are worth retrying — 401 / 403 / 404 / 422
 *    mean this request itself is wrong, and resending five times will not turn it green; that
 *    just makes the user wait;
 * 2. Retry all 5xx: that is the server's own side, often clears after a while;
 * 3. **Retry everything with no status code**: network failure, stream cut mid-read, no data
 *    stream, gateway aborted midway… these are precisely the most retry-worthy class, and none
 *    carry a status code. This default also degrades "an adapter point forgot to attach a
 *    status" into a few extra tries, instead of "an otherwise recoverable error is reported
 *    straight away".
 *
 * There is no longer a "we declare it dead ourselves" class: the context prefix gate is
 * removed, there are no more interception errors, and everything retryable is judged by the
 * rules above.
 */
export function isRetryable(err: unknown): boolean {
  if (err instanceof AiRequestError && err.status !== undefined) {
    const s = err.status
    return s === 408 || s === 409 || s === 425 || s === 429 || s >= 500
  }
  return true
}

/** How long to wait before the nth retry (n starts at 1): double increment, capped at 4 seconds */
export function retryDelayMs(n: number): number {
  return Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** Math.max(0, n - 1))
}

/**
 * Wait a bit then send again.
 *
 * Interruptible: the backoff is at most 4 seconds; after the user hits "stop", they should not
 * have to wait out the whole step. A substitute can be injected (AgentRunOptions.sleep), so
 * tests need not wait for real.
 */
export function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (ms <= 0 || signal?.aborted) {
      resolve()
      return
    }
    const done = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done)
  })
}
