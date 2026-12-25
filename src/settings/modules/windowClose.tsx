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
  title: 'Window close behavior',
  description: 'What happens when clicking close: ask every time, quit directly, or minimize to tray and keep running.',
  fields: [
    {
      key: 'behavior',
      type: 'select',
      label: 'When closing the window',
      description: 'How closing the main window is handled',
      options: CLOSE_BEHAVIORS.map((m) => ({ value: m, label: CLOSE_BEHAVIOR_LABEL[m] })),
    },
  ],
  get: () => ({ behavior: closeBehavior() }),
  set: async (patch) => {
    const value = patch.behavior
    if (typeof value !== 'string' || !CLOSE_BEHAVIORS.includes(value as CloseBehavior)) {
      return { ok: false, error: 'behavior must be ask, close, or tray' }
    }
    const next = await setCloseBehavior(value as CloseBehavior)
    if (next !== value) return { ok: false, error: 'Window close behavior cannot be changed in this environment' }
    return { ok: true }
  },
  form: CloseBehaviorForm,
})