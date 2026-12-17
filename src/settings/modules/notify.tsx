/**
 * Built-in setting module: agent message notification sound (Settings → Notifications).
 * Backed by lib/agentNotify; the form reuses the real NotifyPanel settings UI.
 */
import {
  AGENT_NOTIFY_LABEL,
  AGENT_NOTIFY_PRESETS,
  loadAgentNotifySettings,
  setAgentNotifySettings,
  useAgentNotifySettings,
  type AgentNotifyPreset,
  type AgentNotifySettings,
} from '../../lib/agentNotify'
import { NotifyPanel } from '../../components/settings/NotifyPanel'
import { registerSettingModule } from '../registry'
import { noopToast } from './appearanceShared'

function AgentNotifyForm() {
  const settings = useAgentNotifySettings()
  return <NotifyPanel settings={settings} onChange={setAgentNotifySettings} onToast={noopToast} />
}

registerSettingModule({
  id: 'notify.agent',
  title: '智能体消息提示音',
  description: '智能体页不在前台时，收到私聊回复或群里 @ 你的消息是否响铃、使用的音色与音量。',
  fields: [
    { key: 'enabled', type: 'boolean', label: '开启提示音', description: '总开关：关闭后收到消息不响铃' },
    { key: 'volume', type: 'number', label: '音量', description: '0 到 1 之间的音量，0 为静音', min: 0, max: 1, step: 0.05 },
    {
      key: 'preset',
      type: 'select',
      label: '提示音音色',
      description: '内置音色，或 custom 自定义音频',
      options: AGENT_NOTIFY_PRESETS.map((p) => ({
        value: p,
        label: p === 'custom' ? '自定义音频' : AGENT_NOTIFY_LABEL[p],
      })),
    },
    { key: 'customPath', type: 'string', label: '自定义音频路径', description: 'preset 为 custom 时播放的本地音频文件路径' },
    { key: 'customName', type: 'string', label: '自定义音频名称', description: '自定义音频在界面上的显示名' },
  ],
  get: () => {
    const s = loadAgentNotifySettings()
    return {
      enabled: s.enabled,
      volume: s.volume,
      preset: s.preset,
      customPath: s.customPath ?? '',
      customName: s.customName ?? '',
    }
  },
  set: (patch) => {
    const next: Partial<AgentNotifySettings> = {}
    if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled
    if (typeof patch.volume === 'number') next.volume = patch.volume
    if (typeof patch.preset === 'string' && AGENT_NOTIFY_PRESETS.includes(patch.preset as AgentNotifyPreset)) {
      next.preset = patch.preset as AgentNotifyPreset
    }
    if (typeof patch.customPath === 'string') next.customPath = patch.customPath
    if (typeof patch.customName === 'string') next.customName = patch.customName
    if (!Object.keys(next).length) return { ok: false, error: '没有可应用的选项' }
    setAgentNotifySettings(next)
    return { ok: true }
  },
  form: AgentNotifyForm,
})