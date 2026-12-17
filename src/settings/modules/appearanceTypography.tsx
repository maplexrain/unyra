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
  title: '全局字体与排版',
  description: '应用的全局字体、UI 字号系数，以及文字描边的开关、颜色与厚度。',
  fields: [
    {
      key: 'fontFamily',
      type: 'string',
      label: '全局字体',
      description: '界面使用的 CSS 字体栈（例如 Microsoft YaHei, sans-serif）；空字符串表示跟随系统',
      placeholder: "'Microsoft YaHei', sans-serif",
    },
    {
      key: 'uiFontScale',
      type: 'number',
      label: 'UI 字号',
      description: '全局 UI 字体大小系数（1 为默认）',
      min: UI_FONT_SCALE_MIN,
      max: UI_FONT_SCALE_MAX,
      step: 0.05,
    },
    { key: 'textStrokeEnabled', type: 'boolean', label: '文字描边', description: '是否给界面文字加描边' },
    { key: 'textStrokeColor', type: 'string', label: '描边颜色', description: '描边颜色（任意 CSS 颜色）' },
    {
      key: 'textStrokeWidth',
      type: 'number',
      label: '描边厚度',
      description: '描边厚度（em）',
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