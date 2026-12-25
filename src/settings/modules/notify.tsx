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
  title: 'Agent message sound',
  description: 'Whether to play a sound when the agent page is in the background and you get a direct reply or a group mention, plus its tone and volume.',
  fields: [
    { key: 'enabled', type: 'boolean', label: 'Enable sound', description: 'Master switch: no sound when off' },
    { key: 'volume', type: 'number', label: 'Volume', description: 'Volume from 0 to 1; 0 is muted', min: 0, max: 1, step: 0.05 },
    {
      key: 'preset',
      type: 'select',
      label: 'Sound tone',
      description: 'Built-in tone, or custom audio',
      options: AGENT_NOTIFY_PRESETS.map((p) => ({
        value: p,
        label: p === 'custom' ? 'Custom audio' : AGENT_NOTIFY_LABEL[p],
      })),
    },
    { key: 'customPath', type: 'string', label: 'Custom audio path', description: 'Local audio file path played when preset is custom' },
    { key: 'customName', type: 'string', label: 'Custom audio name', description: 'Display name of the custom audio' },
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
    if (!Object.keys(next).length) return { ok: false, error: 'No applicable options' }
    setAgentNotifySettings(next)
    return { ok: true }
  },
  form: AgentNotifyForm,
})