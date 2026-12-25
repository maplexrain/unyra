import { t } from '../../../i18n'
import {
  HIGHLIGHT_COLORS,
  highlightColorValue,
  highlightSwatchColor,
  type HighlightColorKey,
} from '../../../../shared/annotationHighlights'

interface SwatchesProps {
  /** Omit to render no active ring (selection menu doesn't carry the existing mark's color) */
  value?: HighlightColorKey
  onChange: (color: HighlightColorKey) => void
  size?: 'sm' | 'md'
  className?: string
}

export function HighlightSwatches({ value, onChange, size = 'md', className }: SwatchesProps) {
  const active = value === undefined ? undefined : highlightColorValue(value)
  return (
    <div className={`moji-hl-swatches ${className ?? ''}`} role="group" aria-label={t('Highlight color')} data-highlight-swatches>
      {HIGHLIGHT_COLORS.map((def) => {
        const selected = active === def.key
        const swatch = def.key === 'theme' ? undefined : highlightSwatchColor(def.key)
        return (
          <button
            key={def.key}
            type="button"
            className={`moji-hl-swatch ${def.key === 'theme' ? 'moji-hl-swatch-theme' : ''} ${size === 'sm' ? 'is-sm' : ''} ${selected ? 'is-active' : ''}`}
            style={swatch ? { backgroundColor: swatch } : undefined}
            aria-label={t(def.label)}
            aria-pressed={active === undefined ? undefined : selected}
            title={t(def.label)}
            data-highlight-color={def.key}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation()
              onChange(def.key)
            }}
          />
        )
      })}
    </div>
  )
}

/** Secondary menu content shown when hovering the selection menu's "mark" item. */
export function HighlightColorMenu({ onPick }: { onPick: (color: HighlightColorKey) => void }) {
  return (
    <div className="moji-hl-menu flex items-center gap-2" data-highlight-submenu>
      <span className="moji-hl-menu-label">{t('Highlight color')}</span>
      <HighlightSwatches size="sm" onChange={onPick} />
    </div>
  )
}

/** Palette row pinned to the top of the level-1 / level-2 gloss tips. */
export function HighlightTipRow({
  value,
  onChange,
}: {
  value?: HighlightColorKey
  onChange: (color: HighlightColorKey) => void
}) {
  return (
    <div className="moji-tip-hl-row" data-tip-highlight-row>
      <span className="moji-tip-hl-label">{t('Highlight color')}</span>
      <HighlightSwatches value={value ?? 'theme'} onChange={onChange} />
    </div>
  )
}