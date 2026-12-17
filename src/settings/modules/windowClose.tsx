/**
 * Built-in setting module: window close behavior (Settings → Window).
 * The policy lives in the main process (global.yaml), so set() is async.
 * Form reuses the real WindowPanel settings UI.
 */
import {
  CLOSE_BEHAVIOR_LABEL,
  CLOSE_BEHAVIORS,
  closeBehavior,
  setCloseBehavior,
  type CloseBehavior,
} from '../../lib/closeBehavior'
import { WindowPanel } from '../../components/settings/WindowPanel'
import { registerSettingModule } from '../registry'
import { noopToast } from './appearanceShared'

function CloseBehaviorForm() {
  return <WindowPanel onToast={noopToast} />
}

registerSettingModule({
  id: 'window.closeBehavior',
  title: '窗口关闭行为',
  description: '点击关闭按钮时的行为：每次询问、直接关闭程序，或最小化到系统托盘继续后台运行。',
  fields: [
    {
      key: 'behavior',
      type: 'select',
      label: '关闭窗口时',
      description: '关闭主窗口时的处理方式',
      options: CLOSE_BEHAVIORS.map((m) => ({ value: m, label: CLOSE_BEHAVIOR_LABEL[m] })),
    },
  ],
  get: () => ({ behavior: closeBehavior() }),
  set: async (patch) => {
    const value = patch.behavior
    if (typeof value !== 'string' || !CLOSE_BEHAVIORS.includes(value as CloseBehavior)) {
      return { ok: false, error: 'behavior 必须是 ask / close / tray 之一' }
    }
    const next = await setCloseBehavior(value as CloseBehavior)
    if (next !== value) return { ok: false, error: '当前环境无法修改窗口关闭行为' }
    return { ok: true }
  },
  form: CloseBehaviorForm,
})