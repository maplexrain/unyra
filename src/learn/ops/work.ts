/**
 * Role work management surface: delegates directly to the agent/work manager.
 * It lives in its own file so agentOps wiring stays layered with the implementation (learn/ops/*
 * only does assembly).
 */
import type { WorkSandboxApi } from '../../agent/roleWork/types'
import type { WorkManager } from '../../agent/work/manager'

export function createWorkOps(manager: WorkManager): WorkSandboxApi {
  return manager.api
}
