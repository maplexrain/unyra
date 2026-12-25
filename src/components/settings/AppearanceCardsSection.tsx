/**
 * Settings → Appearance: the 3D feel of the message card deck.
 *
 * Display only; the value lives in Appearance (see lib/appearance), and the chat panel reads the
 * same settings. Parameters align with the card prototype: depth, flip trajectory, spring feel.
 */

import { Layers3 } from 'lucide-react'
import {
  CARD_STACK_DEPTH_MAX,
  CARD_STACK_DEPTH_MIN,
  type Appearance,
  type CardStackFeel,
  type CardStackMotion,
} from '../../lib/appearance'
import { t } from '../../i18n'

const MOTIONS: Array<{ value: CardStackMotion; label: string; hint: string }> = [
  { value: 'arc', label: 'Arc tuck', hint: 'Pull the current card out, then sink it back into the deck from the side' },
  { value: 'peel', label: 'Depth flip', hint: 'Greater front-to-back travel when flipping, like lifting a sheet of paper' },
  { value: 'fan', label: 'Fan shuffle', hint: 'Sweep out like a fan and tuck back in when flipping' },
]

const FEELS: Array<{ value: CardStackFeel; label: string; hint: string }> = [
  { value: 'soft', label: 'Soft', hint: 'Slower with a softer settle' },
  { value: 'crisp', label: 'Crisp', hint: 'Default; clean and decisive settle' },
  { value: 'bouncy', label: 'Bouncy', hint: 'Settles with a slight bounce' },
]

interface Props {
  depth: number
  feel: CardStackFeel
  motion: CardStackMotion
  onChange: (patch: Partial<Appearance>) => void
  highlighted: boolean
  highlightKey: string
}

function ChoiceRow<T extends string>({
  label,
  value,
  options,
  onPick,
}: {
  label: string
  value: T
  options: Array<{ value: T; label: string; hint: string }>
  onPick: (value: T) => void
}) {
  return (
  <div className="flex flex-col gap-2">
    <span className="text-[12px] font-medium text-ink-soft">{label}</span>
    <div className="grid gap-1.5 sm:grid-cols-3">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          title={t(option.hint)}
          onClick={() => onPick(option.value)}
          className={
            'rounded-lg border px-2.5 py-2 text-left transition ' +
            (value === option.value
              ? 'border-seal bg-seal/10 text-seal-deep shadow-2xs'
              : 'border-line bg-card text-ink-soft hover:border-seal/60 hover:text-seal')
          }
        >
          <div className="text-[11.5px] font-medium">{t(option.label)}</div>
          <div className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-ink-faint">{t(option.hint)}</div>
        </button>
      ))}
    </div>
  </div>
  )
}

export function AppearanceCardsSection({
  depth,
  feel,
  motion,
  onChange,
  highlighted,
  highlightKey,
}: Props) {
  return (
    <div id="settings-section-cards" className="flex flex-col gap-3 scroll-mt-4">
      <section className="rounded-xl border border-line bg-card/60 p-3.5">
        <div className="flex gap-2.5">
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-card text-seal">
            <Layers3 size={15} />
          </div>
          <div className="min-w-0 flex-1">
            <div
              key={highlightKey}
              className={`text-[13px] font-medium text-ink-strong ${highlighted ? 'moji-setting-highlight' : ''}`}
            >
              {t('Message deck')}
            </div>
            <div className="mt-0.5 text-[11px] leading-relaxed text-ink-soft">
              {t('Consecutive messages from the same agent stack as a deck; trailing cards stay full-size, blurred and dimmed.')}
            </div>

            <div className="mt-3 flex flex-col gap-3">
              <label className="flex flex-col gap-2">
                <span className="flex items-center justify-between text-[12px] font-medium text-ink-soft">
                  <span>{t('3D depth')}</span>
                  <span className="font-mono text-seal-deep">{depth.toFixed(2)}×</span>
                </span>
                <input
                  type="range"
                  min={CARD_STACK_DEPTH_MIN}
                  max={CARD_STACK_DEPTH_MAX}
                  step={0.05}
                  value={depth}
                  onChange={(e) => onChange({ cardStackDepth: Number(e.target.value) })}
                  className="h-1.5 w-full cursor-pointer accent-seal"
                />
                <span className="text-[10px] text-ink-faint">{t('Larger values increase front-back separation when flipping for more depth; card positions stay fixed.')}</span>
              </label>

              <div className="border-t border-line/40 pt-3">
                <ChoiceRow
                  label={t('Flip path')}
                  value={motion}
                  options={MOTIONS}
                  onPick={(v) => onChange({ cardStackMotion: v })}
                />
              </div>

              <ChoiceRow
                label={t('Spring feel')}
                value={feel}
                options={FEELS}
                onPick={(v) => onChange({ cardStackFeel: v })}
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
