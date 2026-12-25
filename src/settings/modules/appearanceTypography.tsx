/**
 * Built-in setting module: global font, UI font scale and text stroke
 * (Settings → Appearance → Typography). Form reuses the real AppearancePanel UI.
 */
import {
  UI_FONT_SCALE_MAX,
  UI_FONT_SCALE_MIN,
  getAppearance,
  useAppearance,
} from '../../lib/appearance'
import { AppearancePanel } from '../../components/settings/AppearancePanel'
import { registerSettingModule } from '../registry'
import { fullAppearance, noopToast, patchAppearance } from './appearanceShared'

function TypographyForm() {
  const appearance = useAppearance()
  return (
    <AppearancePanel appearance={appearance} onChange={patchAppearance} onToast={noopToast} activeSubTab="typography" />
  )
}

registerSettingModule({
  id: 'appearance.typography',
  title: 'Global font & typography',
  description: 'Global font, UI font scale, and text stroke toggle, color, and width.',
  fields: [
    {
      key: 'fontFamily',
      type: 'string',
      label: 'Global font',
      description: 'CSS font stack used by the UI (e.g. Microsoft YaHei, sans-serif); empty string follows the system',
      placeholder: "'Microsoft YaHei', sans-serif",
    },
    {
      key: 'uiFontScale',
      type: 'number',
      label: 'UI font size',
      description: 'Global UI font scale (1 is default)',
      min: UI_FONT_SCALE_MIN,
      max: UI_FONT_SCALE_MAX,
      step: 0.05,
    },
    { key: 'textStrokeEnabled', type: 'boolean', label: 'Text stroke', description: 'Whether UI text is outlined' },
    { key: 'textStrokeColor', type: 'string', label: 'Outline color', description: 'Outline color (any CSS color)' },
    {
      key: 'textStrokeWidth',
      type: 'number',
      label: 'Outline width',
      description: 'Outline width (em)',
      min: 0,
      max: 1,
      step: 0.05,
    },
  ],
  get: () => {
    const a = fullAppearance(getAppearance())
    return {
      fontFamily: a.fontFamily ?? '',
      uiFontScale: a.uiFontScale,
      textStrokeEnabled: !!a.textStrokeEnabled,
      textStrokeColor: a.textStrokeColor ?? '',
      textStrokeWidth: a.textStrokeWidth ?? 0,
    }
  },
  set: (patch) => {
    const next: Record<string, unknown> = {}
    if (patch.fontFamily !== undefined) next.fontFamily = String(patch.fontFamily)
    if (patch.uiFontScale !== undefined) next.uiFontScale = patch.uiFontScale
    if (patch.textStrokeEnabled !== undefined) next.textStrokeEnabled = !!patch.textStrokeEnabled
    if (patch.textStrokeColor !== undefined) next.textStrokeColor = String(patch.textStrokeColor)
    if (patch.textStrokeWidth !== undefined) next.textStrokeWidth = patch.textStrokeWidth
    patchAppearance(next)
    return { ok: true }
  },
  form: TypographyForm,
})