/**
 * Setting module center ops for the sandbox (role + work): api.setting.set validates options,
 * posts a setting bubble into the current channel (group if the newest inbound came from the
 * group chat, else the user DM), waits SETTING_APPLY_DELAY_MS so the change is visibly
 * rendered, then applies the module's set() and writes the final status back onto the bubble.
 */
import type { AgentVoice } from '../../agent/agentProfile'
import { profileOf, updateAgentProfile } from '../../agent/agentProfile'
import { loadAgentSettings } from '../../agent/settings'
import type { ChannelMessage, ChannelSetting } from '../../agent/types'
import type { SettingOps } from '../../agent/sandbox/types'
import {
  AGENT_STRATEGY_SETTING_ID,
  agentStrategyViewOf,
  applyAgentStrategySelection,
} from '../../agent/strategy'
import {
  SETTING_APPLY_DELAY_MS,
  applySettingPatch,
  getSettingModule,
  validateSettingPatch,
} from '../../settings'
import { t } from '../../i18n'
import type { LearnStore } from '../types'
import { appendGroupMessage, patchGroupMessage } from '../groupChat'
import { groupPeer, outboundEnvelope, peerOf, userPeer } from './channels'

export interface SettingOpsDeps {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  conversationId: string
  goalId?: string
  agentId: string
  voice: AgentVoice
  roleName: string
  appendChannel: (convId: string, envelope: ChannelMessage) => void
}

export function createSettingOps(deps: SettingOpsDeps): SettingOps {
  const { getLatest, set, conversationId, goalId, agentId, voice, roleName, appendChannel } = deps
  return {
    set: async (id: string, patch: Record<string, unknown>, description?: string) => {
      const isAgentStrategy = id === AGENT_STRATEGY_SETTING_ID
      const module = isAgentStrategy ? undefined : getSettingModule(id)
      if (!module && !isAgentStrategy) {
        return { ok: false, error: `No setting module with id "${id}". Use api.setting.list() or search() to get a stable id.` }
      }

      let title = module?.title ?? t('Agent strategy')
      let validatedPatch: Record<string, unknown>
      if (isAgentStrategy) {
        const profile = profileOf(loadAgentSettings(), agentId)
        const selected = applyAgentStrategySelection(profile, patch)
        if (!selected.ok) return { ok: false, error: selected.error }
        validatedPatch = selected.selection as Record<string, unknown>
        title = t('Agent strategy')
      } else {
        const validated = validateSettingPatch(module!, patch)
        if (!validated.ok) return { ok: false, error: validated.error }
        validatedPatch = validated.patch
      }

      const conv = getLatest().conversations.find((c) => c.id === conversationId)
      const lastInbound = [...(conv?.channels ?? [])].reverse().find((m) => m.direction === 'in' && m.kind !== 'work')
      const channel = lastInbound?.kind === 'group' ? 'group' : 'user'
      const threadId =
        channel === 'group' ? [...(conv?.channels ?? [])].reverse().find((m) => m.kind === 'group')?.threadId : undefined
      const text = description?.trim() || (isAgentStrategy ? t('Adjusted agent strategy') : t('Adjusted setting: {0}', title))
      const settingId = crypto.randomUUID()
      const setting: ChannelSetting = {
        id: settingId,
        moduleId: isAgentStrategy ? AGENT_STRATEGY_SETTING_ID : module!.id,
        moduleTitle: title,
        description: text,
        patch: validatedPatch,
        status: 'pending',
        ...(isAgentStrategy ? { agentId } : {}),
      }
      const message = outboundEnvelope({
        id: settingId,
        channel,
        from: peerOf('agent', voice, roleName),
        to: channel === 'group' ? groupPeer() : userPeer(),
        text,
        ...(goalId && channel === 'group' ? { goalId } : {}),
        ...(threadId ? { threadId } : {}),
        setting,
      })
      appendChannel(conversationId, message)
      if (channel === 'group') appendGroupMessage(message)
      return await new Promise((resolve) => {
        setTimeout(async () => {
          const applied = isAgentStrategy
            ? await applyAgentStrategy(agentId, validatedPatch)
            : await applySettingPatch(module!, validatedPatch)
          const finalSetting: ChannelSetting = applied.ok
            ? { ...setting, status: 'applied' }
            : { ...setting, status: 'failed', error: applied.error }
          const state = getLatest()
          const cur = state.conversations.find((c) => c.id === conversationId)
          if (cur) {
            const conversations = state.conversations.map((c) =>
              c.id === conversationId
                ? {
                    ...c,
                    channels: (c.channels ?? []).map((m) => (m.id === message.id ? { ...m, setting: finalSetting } : m)),
                    updatedAt: Date.now(),
                  }
                : c,
            )
            set({ ...state, conversations })
          }
          if (channel === 'group') patchGroupMessage(message.id, { setting: finalSetting })
          resolve(
            applied.ok
              ? {
                  ok: true,
                  id: setting.moduleId,
                  title,
                  description: text,
                  applied: validatedPatch,
                  current: applied.values,
                }
              : { ok: false, id: setting.moduleId, error: applied.error },
          )
        }, SETTING_APPLY_DELAY_MS)
      })
    },
  }
}

/** Apply an already-validated strategy selection; returns the fresh view for the receipt. */
async function applyAgentStrategy(
  agentId: string,
  patch: Record<string, unknown>,
): Promise<{ ok: true; values: Record<string, unknown> } | { ok: false; error: string }> {
  const current = profileOf(loadAgentSettings(), agentId)
  const applied = applyAgentStrategySelection(current, patch)
  if (!applied.ok) return { ok: false, error: applied.error }
  updateAgentProfile(agentId, { strategies: applied.strategies })
  return {
    ok: true,
    values: agentStrategyViewOf(profileOf(loadAgentSettings(), agentId)) as unknown as Record<string, unknown>,
  }
}