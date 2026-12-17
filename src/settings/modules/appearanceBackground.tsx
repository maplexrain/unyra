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
  { value: 'cover', label: '铺满裁剪' },
  { value: 'contain', label: '完整包含' },
  { value: 'center', label: '原始居中' },
  { value: 'repeat', label: '平铺重复' },
]

const ORDERS: Array<{ value: SlideshowOrder; label: string }> = [
  { value: 'sequence', label: '顺序播放' },
  { value: 'random', label: '随机播放' },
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
  title: '全局图片背景',
  description: '界面全局图片背景的开关、单张/轮播模式、图片选择、填充方式、模糊、界面透明度与轮播节奏。',
  fields: [
    { key: 'enabled', type: 'boolean', label: '启用全局图片背景', description: '是否显示全局图片背景' },
    {
      key: 'mode',
      type: 'select',
      label: '背景模式',
      description: '单张图片或图片组轮播',
      options: [
        { value: 'single', label: '单张图片' },
        { value: 'slideshow', label: '图片组轮播' },
      ],
    },
    {
      key: 'singleImageUrl',
      type: 'string',
      label: '单张背景图',
      description: '单张模式选中的图片引用（asset: 本地资源 / preset: 内置壁纸 / https: 网络地址）',
    },
    { key: 'activeGroupId', type: 'string', label: '轮播图片组', description: '轮播模式当前激活的图片组 id' },
    {
      key: 'fit',
      type: 'select',
      label: '填充方式',
      description: '背景图片的填充策略',
      options: FITS.map((f) => ({ value: f.value, label: f.label })),
    },
    {
      key: 'blur',
      type: 'number',
      label: '背景模糊',
      description: '背景高斯模糊半径（px）',
      min: 0,
      max: 30,
      step: 1,
    },
    {
      key: 'uiOpacity',
      type: 'number',
      label: '界面透明度',
      description: '界面不透明度（%），越低越能透出背景',
      min: 30,
      max: 95,
      step: 1,
    },
    {
      key: 'slideshowInterval',
      type: 'number',
      label: '轮播间隔',
      description: '轮播时每张图片停留的秒数',
      min: 5,
      max: 3600,
      step: 5,
    },
    {
      key: 'slideshowOrder',
      type: 'select',
      label: '轮播顺序',
      description: '轮播播放顺序',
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