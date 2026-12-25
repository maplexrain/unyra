/**
 * Built-in setting module: update preferences (Settings → Update): automatic update checks and
 * update channel. Stored in the main process (global.yaml), so set() is async.
 * Form reuses the real UpdatePanel settings UI.
 */
import {
  loadAutoUpdate,
  loadChannel,
  setAutoUpdate,
  setChannel,
  type UpdateChannel,
} from '../../lib/update'
import { UpdatePanel } from '../../components/settings/UpdatePanel'
import { registerSettingModule } from '../registry'

let cachedAuto = true
let cachedChannel: UpdateChannel = 'stable'
let primed = false

function refreshCache(): void {
  // Node-side module evaluation (unit tests / tooling) has no native bridge to query.
  if (typeof window === 'undefined') return
  void loadAutoUpdate().then((v) => {
    cachedAuto = v
  })
  void loadChannel().then((v) => {
    cachedChannel = v
  })
}

function UpdateForm() {
  return <UpdatePanel />
}

registerSettingModule({
  id: 'update.preferences',
  title: 'Update settings',
  description: 'Whether to check for updates automatically, and whether to receive stable or beta updates.',
  fields: [
    { key: 'autoUpdate', type: 'boolean', label: 'Check for updates automatically', description: 'Check for new versions at startup and periodically in the background' },
    {
      key: 'channel',
      type: 'select',
      label: 'Update channel',
      description: 'Stable receives releases only; beta also receives previews',
      options: [
        { value: 'stable', label: 'Stable' },
        { value: 'beta', label: 'Beta' },
      ],
    },
  ],
  get: () => {
    if (!primed) {
      primed = true
      refreshCache()
    }
    return { autoUpdate: cachedAuto, channel: cachedChannel }
  },
  set: async (patch) => {
    if (patch.autoUpdate !== undefined) {
      const v = await setAutoUpdate(!!patch.autoUpdate)
      cachedAuto = v
      if (v !== !!patch.autoUpdate) return { ok: false, error: 'Auto-update cannot be changed in this environment' }
    }
    if (patch.channel !== undefined) {
      if (patch.channel !== 'stable' && patch.channel !== 'beta') {
        return { ok: false, error: 'channel must be stable or beta' }
      }
      const v = await setChannel(patch.channel)
      cachedChannel = v
      if (v !== patch.channel) return { ok: false, error: 'Update channel cannot be changed in this environment' }
    }
    return { ok: true }
  },
  form: UpdateForm,
})