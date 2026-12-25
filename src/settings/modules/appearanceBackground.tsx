/**
 * Built-in setting module: global image background (Settings → Appearance → Background).
 * Form reuses the real AppearancePanel UI (image groups, uploads, slideshow, etc.).
 */
import { DEFAULT_CUSTOM_BACKGROUND, type BackgroundFit, type SlideshowOrder } from '../../lib/customBackground'
import { getAppearance, useAppearance } from '../../lib/appearance'
import { AppearancePanel } from '../../components/settings/AppearancePanel'
import { registerSettingModule } from '../registry'
import { noopToast, patchAppearance, patchCustomBg } from './appearanceShared'

const FITS: Array<{ value: BackgroundFit; label: string }> = [
  { value: 'cover', label: 'Cover (crop)' },
  { value: 'contain', label: 'Contain' },
  { value: 'center', label: 'Center' },
  { value: 'repeat', label: 'Tile' },
]

const ORDERS: Array<{ value: SlideshowOrder; label: string }> = [
  { value: 'sequence', label: 'Sequential' },
  { value: 'random', label: 'Random' },
]

function BackgroundForm() {
  const appearance = useAppearance()
  return (
    <AppearancePanel
      appearance={appearance}
      onChange={patchAppearance}
      onToast={noopToast}
      activeSubTab="background"
    />
  )
}

registerSettingModule({
  id: 'appearance.background',
  title: 'Global image background',
  description: 'Global image background switch, single/slideshow mode, image selection, fill mode, blur, UI opacity, and slideshow pacing.',
  fields: [
    { key: 'enabled', type: 'boolean', label: 'Enable global image background', description: 'Whether the global image background is shown' },
    {
      key: 'mode',
      type: 'select',
      label: 'Background mode',
      description: 'Single image or image group slideshow',
      options: [
        { value: 'single', label: 'Single image' },
        { value: 'slideshow', label: 'Image group slideshow' },
      ],
    },
    {
      key: 'singleImageUrl',
      type: 'string',
      label: 'Single background image',
      description: 'Image reference selected in single mode (asset: local asset / preset: built-in wallpaper / https: URL)',
    },
    { key: 'activeGroupId', type: 'string', label: 'Slideshow group', description: 'Active image group id in slideshow mode' },
    {
      key: 'fit',
      type: 'select',
      label: 'Fill mode',
      description: 'Fill strategy for the background image',
      options: FITS.map((f) => ({ value: f.value, label: f.label })),
    },
    {
      key: 'blur',
      type: 'number',
      label: 'Background blur',
      description: 'Gaussian blur radius for the background (px)',
      min: 0,
      max: 30,
      step: 1,
    },
    {
      key: 'uiOpacity',
      type: 'number',
      label: 'UI opacity',
      description: 'UI opacity (%); lower values show more of the background',
      min: 30,
      max: 95,
      step: 1,
    },
    {
      key: 'slideshowInterval',
      type: 'number',
      label: 'Slideshow interval',
      description: 'Seconds each image stays during slideshow',
      min: 5,
      max: 3600,
      step: 5,
    },
    {
      key: 'slideshowOrder',
      type: 'select',
      label: 'Slideshow order',
      description: 'Slideshow playback order',
      options: ORDERS.map((o) => ({ value: o.value, label: o.label })),
    },
  ],
  get: () => {
    const bg = getAppearance().customBg ?? DEFAULT_CUSTOM_BACKGROUND
    return {
      enabled: !!bg.enabled,
      mode: bg.mode,
      singleImageUrl: bg.singleImageUrl,
      activeGroupId: bg.activeGroupId,
      fit: bg.fit,
      blur: bg.blur,
      uiOpacity: bg.uiOpacity,
      slideshowInterval: bg.slideshowInterval,
      slideshowOrder: bg.slideshowOrder,
    }
  },
  set: (patch) => {
    const next: Record<string, unknown> = {}
    if (patch.enabled !== undefined) next.enabled = !!patch.enabled
    if (patch.mode !== undefined) next.mode = patch.mode
    if (patch.singleImageUrl !== undefined) next.singleImageUrl = patch.singleImageUrl
    if (patch.activeGroupId !== undefined) next.activeGroupId = patch.activeGroupId
    if (patch.fit !== undefined) next.fit = patch.fit
    if (patch.blur !== undefined) next.blur = patch.blur
    if (patch.uiOpacity !== undefined) next.uiOpacity = patch.uiOpacity
    if (patch.slideshowInterval !== undefined) next.slideshowInterval = patch.slideshowInterval
    if (patch.slideshowOrder !== undefined) next.slideshowOrder = patch.slideshowOrder
    patchCustomBg(next)
    return { ok: true }
  },
  form: BackgroundForm,
})