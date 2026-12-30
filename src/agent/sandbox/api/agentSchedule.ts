/**
 * api.agentSchedule.*: role-layer-only scheduled starts for the calling agent entity.
 * - agentSchedule.list: schedules owned by this agent with their current state + summary;
 * - agentSchedule.create: create either an interval schedule (`count` + `intervalMinutes`, optional
 *   `firstAt`) or a one-off schedule (`at`, or `date` + `time`), always requiring `purpose`;
 * - agentSchedule.cancel: cancel an active schedule by id.
 * When due, the host injects the purpose directly into this agent's role layer (no channel message).
 */
import { asText } from '../refs'
import { wrapApi } from '../wrap'
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions } from '../types'

function parseCreateArg(args: unknown[]): Record<string, unknown> {
  const first = args[0]
  if (!first || typeof first !== 'object' || Array.isArray(first)) return {}
  const record = first as Record<string, unknown>
  const nested = record.schedule
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    const merged: Record<string, unknown> = { ...(nested as Record<string, unknown>) }
    for (const key of ['purpose', 'description', 'goal']) {
      if (merged[key] === undefined && record[key] !== undefined) merged[key] = record[key]
    }
    return merged
  }
  // `description` is a common alias for the required purpose.
  if (record.purpose === undefined && record.description !== undefined) {
    return { ...record, purpose: record.description }
  }
  return record
}

export function installAgentScheduleModule(ctx: ApiModuleContext): void {
  const ops = ctx.service<NonNullable<SandboxOptions['agentSchedule']>>('agentSchedule')
  if (!ops) return
  const { api, log } = ctx

  wrapApi(api, 'agentSchedule.list', async () => {
    try {
      return await ops.list()
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }, log)

  wrapApi(api, 'agentSchedule.create', async (args) => {
    try {
      return await ops.create(parseCreateArg(args))
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }, log)

  wrapApi(api, 'agentSchedule.cancel', async (args) => {
    const raw = args[0]
    let id = ''
    if (typeof raw === 'string') id = raw
    else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const record = raw as Record<string, unknown>
      id = asText(record.id ?? record.scheduleId)
    }
    try {
      return await ops.cancel(id.trim())
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }, log)
}

/** Compatibility wrapper for existing callers/tests. */
export function installAgentSchedule(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  installAgentScheduleModule(legacyApiModuleContext(api, opts, log))
}