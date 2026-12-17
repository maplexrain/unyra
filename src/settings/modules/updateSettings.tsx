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
  title: '更新设置',
  description: '是否自动检查更新，以及接收稳定版还是测试版更新。',
  fields: [
    { key: 'autoUpdate', type: 'boolean', label: '自动检查更新', description: '启动时与后台定时检查新版本' },
    {
      key: 'channel',
      type: 'select',
      label: '更新通道',
      description: '稳定版只接收正式版本，测试版接收预览版本',
      options: [
        { value: 'stable', label: '稳定版' },
        { value: 'beta', label: '测试版' },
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
      if (v !== !!patch.autoUpdate) return { ok: false, error: '当前环境无法修改自动更新开关' }
    }
    if (patch.channel !== undefined) {
      if (patch.channel !== 'stable' && patch.channel !== 'beta') {
        return { ok: false, error: 'channel 必须是 stable / beta 之一' }
      }
      const v = await setChannel(patch.channel)
      cachedChannel = v
      if (v !== patch.channel) return { ok: false, error: '当前环境无法修改更新通道' }
    }
    return { ok: true }
  },
  form: UpdateForm,
})