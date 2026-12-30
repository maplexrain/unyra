/**
 * What this file holds: the **transport core** group of the sandbox type contracts — SandboxCall
 * (record of one API call), SandboxRequest / SandboxReply (worker transfer protocol), and
 * ExecuteTool (the shape of the execute tool).
 * Previously written together with the other groups in src/agent/sandbox/types.ts, split here by
 * API capability group; the shapes are unchanged verbatim and are re-exported as-is through the
 * facade src/agent/sandbox/types.ts, so callers' import paths stay the same.
 */
import type { AgentTool } from '../../types'

export interface SandboxCall {
  name: string
  ok: boolean
  /** Wall-clock timestamp (epoch ms) when the call started */
  at?: number
  /** Wall-clock duration in ms until the call settled (sync or async) */
  ms?: number
  /**
   * The message on failure ("which step failed, what to change").
   *
   * Why record this message too: telling the model only "N calls failed" forces it to go back
   * into result to find which item and what went wrong — in one real run it wrote a try/catch
   * to judge success (write-operation failures don't throw at all), then added another read call
   * to confirm whether it was created, wasting two turns. Putting the name and this message at
   * the front of the result lets it fix the problem at a glance.
   */
  message?: string
}

export interface SandboxHelpPayload {
  root: string
  groups: Record<string, string>
  apis: Record<string, string>
}

export interface SandboxRequest {
  body: string
  timeoutMs: number
  /** Aborts the host worker and prevents it from issuing further API calls. */
  signal?: AbortSignal
  callApi: (name: string, args: unknown[]) => Promise<unknown>
  /**
   * Names of the APIs actually mounted in this session (including group methods). The real
   * Worker builds the facade only from this list — unmounted groups must not appear on api,
   * otherwise they are "discoverable but not callable".
   */
  apiNames?: string[]
  /** Root help for this session (already filtered by mounted surface); the Worker-side api.__help() returns it directly */
  rootHelp?: string
  /** Per-session synchronous help for groups/apis, so external execute API packs get __help() in the real Worker too. */
  apiHelp?: SandboxHelpPayload
}

export type SandboxReply =
  | { ok: true; value: unknown; ms: number }
  | { ok: false; error: string }

export interface ExecuteTool extends AgentTool {
  /** Which APIs the latest orchestration actually called (for UI display, not sent into context) */
  lastCalls: () => SandboxCall[]
  /** Companion rexecute tool, sharing the most recently executed code and sandbox */
  rexecute?: AgentTool
  /** Get the full source of the most recently executed code */
  getLastBody?: () => string
}
