/**
 * Setting module center ops for the sandbox (role + work): api.setting.set validates options,
 * posts a setting bubble into the current channel (group if the newest inbound came from the
 * group chat, else the user DM), waits SETTING_APPLY_DELAY_MS so the change is visibly
 * rendered, then applies the module's set() and writes the final status back onto the bubble.
 */
import type { AgentVoice } from '../../agent/agentProfile'
import type { ChannelMessage, ChannelSetting } from '../../agent/types'
import type { SettingOps } from '../../agent/sandbox/types'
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
  voice: AgentVoice
  roleName: string
  appendChannel: (convId: string, envelope: ChannelMessage) => void
}

export function createSettingOps(deps: SettingOpsDeps): SettingOps {
  const { getLatest, set, conversationId, goalId, voice, roleName, appendChannel } = deps
  return {
    set: async (id: string, patch: Record<string, unknown>, description?: string) => {
      const module = getSettingModule(id)
      if (!module) {
        return { ok: false, error: `No setting module with id "${id}". Use api.setting.list() or search() to get a stable id.` }
      }
      const validated = validateSettingPatch(module, patch)
      if (!validated.ok) return { ok: false, error: validated.error }
      const conv = getLatest().conversations.find((c) => c.id === conversationId)
      const lastInbound = [...(conv?.channels ?? [])].reverse().find((m) => m.direction === 'in' && m.kind !== 'work')
      const channel = lastInbound?.kind === 'group' ? 'group' : 'user'
      const threadId =
        channel === 'group' ? [...(conv?.channels ?? [])].reverse().find((m) => m.kind === 'group')?.threadId : undefined
      const text = description?.trim() || t('已调整设置：{0}', module.title)
      const settingId = crypto.randomUUID()
      const setting: ChannelSetting = {
        id: settingId,
        moduleId: module.id,
        moduleTitle: module.title,
        description: text,
        patch: validated.patch,
        status: 'pending',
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
          const applied = await applySettingPatch(module, validated.patch)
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
                  id: module.id,
                  title: module.title,
                  description: text,
                  applied: validated.patch,
                  current: applied.values,
                }
              : { ok: false, id: module.id, error: applied.error },
          )
        }, SETTING_APPLY_DELAY_MS)
      })
    },
  }
}