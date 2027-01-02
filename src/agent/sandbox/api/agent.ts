/**
 * agent group: the shared agent directory plus this agent's own strategy.
 * The host injects strategy ops only for the role layer (work does not carry agent identity),
 * and injects `create` only for the built-in creator role.
 */
import { wrapApi } from '../wrap'
import type { AgentStrategySelection } from '../../../agent/strategy'
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions } from '../types'

export function installAgentModule(ctx: ApiModuleContext): void {
  const agent = ctx.service<NonNullable<SandboxOptions['agent']>>('agent')
  if (!agent) return
  const { api, log } = ctx
  wrapApi(
    api,
    'agent.list',
    () => {
      const agents = agent.list()
      return { agents, count: agents.length }
    },
    log,
  )
  if (agent.strategies) {
    wrapApi(
      api,
      'agent.strategies',
      () => {
        const view = agent.strategies!()
        return { ok: true, ...view }
      },
      log,
    )
  }
  if (agent.setStrategy) {
    wrapApi(
      api,
      'agent.setStrategy',
      (args) => {
        const selection = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as AgentStrategySelection
        const description = typeof args[1] === 'string' ? args[1] : undefined
        return agent.setStrategy!(selection, description)
      },
      log,
    )
  }
  if (agent.create) {
    wrapApi(
      api,
      'agent.create',
      (args) => agent.create!(args[0]),
      log,
    )
  }
}

/** Compatibility wrapper for existing callers/tests. */
export function installAgent(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  installAgentModule(legacyApiModuleContext(api, opts, log))
}
