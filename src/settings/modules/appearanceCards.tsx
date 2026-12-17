/**
 * Built-in setting module: message card stack (Settings → Appearance → Cards).
 * Form reuses the real AppearancePanel settings UI with only that sub-tab shown.
 */
import {
  CARD_STACK_DEPTH_MAX,
  CARD_STACK_DEPTH_MIN,
  getAppearance,
  useAppearance,
  type CardStackFeel,
  type CardStackMotion,
} from '../../lib/appearance'
import { AppearancePanel } from '../../components/settings/AppearancePanel'
import { registerSettingModule } from '../registry'
import { fullAppearance, noopToast, patchAppearance } from './appearanceShared'

const MOTIONS: Array<{ value: CardStackMotion; label: string }> = [
  { value: 'arc', label: '弧线插底' },
  { value: 'peel', label: '纵深掀翻' },
  { value: 'fan', label: '扇形叠牌' },
]

const FEELS: Array<{ value: CardStackFeel; label: string }> = [
  { value: 'soft', label: '柔和' },
  { value: 'crisp', label: '清脆' },
  { value: 'bouncy', label: '弹跳' },
]

function CardsForm() {
  const appearance = useAppearance()
  return <AppearancePanel appearance={appearance} onChange={patchAppearance} onToast={noopToast} activeSubTab="cards" />
}

registerSettingModule({
  id: 'appearance.cards',
  title: '消息实体牌堆',
  description: '连续消息叠成实体牌堆时的 3D 纵深、翻牌轨迹与弹性手感。',
  fields: [
    {
      key: 'cardStackDepth',
      type: 'number',
      label: '牌堆纵深',
      description: '连续消息叠放的纵深强度（倍率）',
      min: CARD_STACK_DEPTH_MIN,
      max: CARD_STACK_DEPTH_MAX,
      step: 0.05,
    },
    {
      key: 'cardStackMotion',
      type: 'select',
      label: '翻牌轨迹',
      description: '翻牌时旧卡的抽离轨迹',
      options: MOTIONS.map((m) => ({ value: m.value, label: m.label })),
    },
    {
      key: 'cardStackFeel',
      type: 'select',
      label: '弹性手感',
      description: '落位动画的速度与回弹手感',
      options: FEELS.map((m) => ({ value: m.value, label: m.label })),
    },
  ],
  get: () => {
    const a = fullAppearance(getAppearance())
    return { cardStackDepth: a.cardStackDepth, cardStackMotion: a.cardStackMotion, cardStackFeel: a.cardStackFeel }
  },
  set: (patch) => {
    const next: Partial<{ cardStackDepth: number; cardStackMotion: CardStackMotion; cardStackFeel: CardStackFeel }> = {}
    if (patch.cardStackDepth !== undefined) next.cardStackDepth = patch.cardStackDepth as number
    if (patch.cardStackMotion !== undefined) {
      if (!MOTIONS.some((m) => m.value === patch.cardStackMotion)) {
        return { ok: false, error: 'cardStackMotion 必须是 arc / peel / fan 之一' }
      }
      next.cardStackMotion = patch.cardStackMotion as CardStackMotion
    }
    if (patch.cardStackFeel !== undefined) {
      if (!FEELS.some((f) => f.value === patch.cardStackFeel)) {
        return { ok: false, error: 'cardStackFeel 必须是 soft / crisp / bouncy 之一' }
      }
      next.cardStackFeel = patch.cardStackFeel as CardStackFeel
    }
    patchAppearance(next)
    return { ok: true }
  },
  form: CardsForm,
})