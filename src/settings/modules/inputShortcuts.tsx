/**
 * Built-in setting module: keyboard shortcuts (Settings → Input → Shortcuts).
 * One field per registered shortcut (key = shortcut id, value = combo string).
 * Form reuses the real InputPanel settings UI.
 */
import { SHORTCUT_DEFS, setShortcut, shortcutRows } from '../../lib/shortcuts'
import InputPanel from '../../components/InputPanel'
import { registerSettingModule } from '../registry'
import { noopToast } from './appearanceShared'

function ShortcutsForm() {
  return <InputPanel onToast={noopToast} />
}

registerSettingModule({
  id: 'input.shortcuts',
  title: 'Shortcuts',
  description: 'Global shortcut bindings (save, find, screenshot, explorer, etc.); values are combo strings like Ctrl+K.',
  // Labels/hints stay English source here; translation is applied at registry emission
  // (settingModuleInfo) so it reads the locale at call time instead of freezing it at module load.
  fields: SHORTCUT_DEFS.map((def) => ({
    key: def.id,
    type: 'string' as const,
    label: def.label,
    description: def.hint,
    placeholder: def.def,
  })),
  get: () => {
    const out: Record<string, unknown> = {}
    for (const row of shortcutRows()) out[row.id] = row.combo
    return out
  },
  set: (patch) => {
    for (const [id, raw] of Object.entries(patch)) {
      if (!SHORTCUT_DEFS.some((d) => d.id === id)) return { ok: false, error: `No such shortcut: ${id}` }
      const res = setShortcut(id, String(raw))
      if (!res.ok) return { ok: false, error: res.error }
    }
    return { ok: true }
  },
  form: ShortcutsForm,
})