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
  { value: 'arc', label: 'Arc tuck' },
  { value: 'peel', label: 'Depth flip' },
  { value: 'fan', label: 'Fan shuffle' },
]

const FEELS: Array<{ value: CardStackFeel; label: string }> = [
  { value: 'soft', label: 'Soft' },
  { value: 'crisp', label: 'Crisp' },
  { value: 'bouncy', label: 'Bouncy' },
]

function CardsForm() {
  const appearance = useAppearance()
  return <AppearancePanel appearance={appearance} onChange={patchAppearance} onToast={noopToast} activeSubTab="cards" />
}

registerSettingModule({
  id: 'appearance.cards',
  title: 'Message deck',
  description: '3D depth, flip trajectory, and bounce feel when consecutive messages stack into physical cards.',
  fields: [
    {
      key: 'cardStackDepth',
      type: 'number',
      label: 'Stack depth',
      description: 'Depth strength of the message stack (multiplier)',
      min: CARD_STACK_DEPTH_MIN,
      max: CARD_STACK_DEPTH_MAX,
      step: 0.05,
    },
    {
      key: 'cardStackMotion',
      type: 'select',
      label: 'Flip path',
      description: 'Exit trajectory of the old card during a flip',
      options: MOTIONS.map((m) => ({ value: m.value, label: m.label })),
    },
    {
      key: 'cardStackFeel',
      type: 'select',
      label: 'Spring feel',
      description: 'Speed and bounce feel of the landing animation',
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
        return { ok: false, error: 'cardStackMotion must be arc, peel, or fan' }
      }
      next.cardStackMotion = patch.cardStackMotion as CardStackMotion
    }
    if (patch.cardStackFeel !== undefined) {
      if (!FEELS.some((f) => f.value === patch.cardStackFeel)) {
        return { ok: false, error: 'cardStackFeel must be soft, crisp, or bouncy' }
      }
      next.cardStackFeel = patch.cardStackFeel as CardStackFeel
    }
    patchAppearance(next)
    return { ok: true }
  },
  form: CardsForm,
})