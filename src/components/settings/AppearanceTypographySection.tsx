/**
 * Settings → Appearance: global font and text stroke section.
 *
 * Presentational component split out of AppearancePanel: owns font selection/scan and stroke
 * color/thickness display; debounced draft state and callbacks are held by the
 * AppearancePanel facade and passed in per item.
 */

import { RefreshCw, Type } from 'lucide-react'
import { type Appearance } from '../../lib/appearance'
import { t } from '../../i18n'
import Switch from '../Switch'

export const PRESET_FONTS = [
  { label: 'System default (follow system)', value: '' },
  { label: 'Microsoft YaHei', value: "'Microsoft YaHei', sans-serif" },
  { label: 'PingFang SC', value: "'PingFang SC', sans-serif" },
  { label: 'Source Han Sans', value: "'Source Han Sans SC', 'Noto Sans SC', sans-serif" },
  { label: 'HarmonyOS Sans', value: "'HarmonyOS Sans SC', sans-serif" },
  { label: 'LXGW WenKai', value: "'LXGW WenKai', cursive, sans-serif" },
  { label: 'Source Han Serif', value: "'Source Han Serif SC', 'Noto Serif SC', serif" },
  { label: 'KaiTi', value: "'KaiTi', 'STKaiti', serif" },
  { label: 'SimSun', value: "'SimSun', 'STSong', serif" },
  { label: 'FangSong', value: "'FangSong', 'STFangsong', serif" },
  { label: 'Segoe UI', value: "'Segoe UI', sans-serif" },
  { label: 'Inter', value: "'Inter', sans-serif" },
  { label: 'Cascadia Mono', value: "'Cascadia Mono', monospace" },
]

const STROKE_PRESET_COLORS = ['#1f1b17', '#ffffff', '#a8432f', '#6e665b', '#000000', '#d0705a', '#5c7a3f', '#2f6ea8']

interface Props {
  /** Whether the current sub tab is highlighted (computed by the facade from highlightSubTab) */
  highlighted: boolean
  /** Key for the highlight animation (computed by the facade from highlightSubTab) */
  highlightKey: string
  fontFamily?: string
  uiFontScale?: number
  textStrokeEnabled?: boolean
  textStrokeColor?: string
  systemFonts: string[]
  scanningFonts: boolean
  customFontInput: string
  onCustomFontInputChange: (v: string) => void
  onChange: (patch: Partial<Appearance>) => void
  onScanSystemFonts: () => void
  /** Local draft of stroke color (value not yet committed while debouncing, see the facade) */
  strokeColorDraft: string
  /** Local draft of stroke thickness (value not yet committed while debouncing, see the facade) */
  strokeWidthDraft: number
  onCommitStrokeColor: (val: string) => void
  onColorPickerChange: (val: string) => void
  onStrokeWidthChange: (val: number) => void
}

export function AppearanceTypographySection({
  highlighted,
  highlightKey,
  fontFamily,
  uiFontScale,
  textStrokeEnabled,
  textStrokeColor,
  systemFonts,
  scanningFonts,
  customFontInput,
  onCustomFontInputChange,
  onChange,
  onScanSystemFonts,
  strokeColorDraft,
  strokeWidthDraft,
  onCommitStrokeColor,
  onColorPickerChange,
  onStrokeWidthChange,
}: Props) {
  return (
    <section id="settings-section-typography" className="flex flex-col gap-3 rounded-xl border border-line bg-card/60 p-3.5 scroll-mt-4">
      <div className="flex items-center justify-between">
        <div
          key={highlightKey}
          className={`flex items-center gap-1.5 text-[13px] font-medium text-ink-strong ${
            highlighted ? 'moji-setting-highlight' : ''
          }`}
        >
          <Type size={14} className="text-seal" />
          <span>{t('Global font & typography')}</span>
        </div>
        <button
          type="button"
          onClick={onScanSystemFonts}
          disabled={scanningFonts}
          className="flex items-center gap-1 rounded-md border border-line bg-card px-2 py-0.5 text-[11px] text-ink-soft hover:border-seal hover:text-seal transition disabled:opacity-50"
          title={t('Scan all fonts installed on the operating system')}
        >
          <RefreshCw size={11} className={scanningFonts ? 'animate-spin' : ''} />
          <span>{scanningFonts ? t('Scanning...') : t('Detect system fonts')}</span>
        </button>
      </div>

      {/* Font dropdown and custom input */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={
              PRESET_FONTS.some((f) => f.value === fontFamily)
                ? fontFamily
                : systemFonts.includes(fontFamily || '')
                  ? fontFamily
                  : '__custom__'
            }
            onChange={(e) => {
              const val = e.target.value
              if (val !== '__custom__') {
                onCustomFontInputChange(val)
                onChange({ fontFamily: val })
              }
            }}
            className="flex-1 min-w-[200px] rounded-lg border border-line bg-card px-2.5 py-1.5 text-[12px] text-ink outline-none focus:border-seal"
          >
            <optgroup label={t('Curated font presets')}>
              {PRESET_FONTS.map((f) => (
                <option key={f.value} value={f.value}>
                  {t(f.label)}
                </option>
              ))}
            </optgroup>
            {systemFonts.length > 0 && (
              <optgroup label={t('System installed fonts ({0})', systemFonts.length)}>
                {systemFonts.map((fam) => (
                  <option key={fam} value={`'${fam}', sans-serif`}>
                    {fam}
                  </option>
                ))}
              </optgroup>
            )}
            <option value="__custom__">{t('Custom font name...')}</option>
          </select>

          <div className="flex items-center gap-1.5 flex-1 min-w-[180px]">
            <input
              type="text"
              placeholder={t('Or enter local font name, e.g. "KaiTi", "Fira Code"...')}
              value={customFontInput}
              onChange={(e) => {
                onCustomFontInputChange(e.target.value)
                onChange({ fontFamily: e.target.value })
              }}
              className="w-full rounded-lg border border-line bg-paper/60 px-2.5 py-1.5 text-[11.5px] text-ink outline-none focus:border-seal font-mono"
            />
            {fontFamily && (
              <button
                type="button"
                onClick={() => {
                  onCustomFontInputChange('')
                  onChange({ fontFamily: '' })
                }}
                className="shrink-0 text-[11px] text-ink-faint hover:text-seal px-1.5 py-1"
                title={t('Restore system default font')}
              >
                {t('Reset')}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Global UI font size factor adjustment */}
      <div className="flex flex-col gap-2 rounded-lg border border-line/60 bg-card/40 p-3 text-[11.5px]">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[12.5px] font-medium text-ink-strong">{t('Global UI font scale')}</div>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[12px] font-semibold text-seal">
              {Math.round((uiFontScale ?? 1.0) * 100)}% ({Number(uiFontScale ?? 1.0).toFixed(2)}x)
            </span>
            {Math.abs((uiFontScale ?? 1.0) - 1.0) > 0.01 && (
              <button
                type="button"
                onClick={() => onChange({ uiFontScale: 1.0 })}
                className="rounded border border-line bg-card px-2 py-0.5 text-[10.5px] text-ink-faint hover:border-seal hover:text-seal transition cursor-pointer"
                title={t('Reset to default 1.00x')}
              >
                {t('Reset')}
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 pt-1">
          <input
            type="range"
            min={0.8}
            max={1.4}
            step={0.05}
            value={uiFontScale ?? 1.0}
            onChange={(e) => onChange({ uiFontScale: Number(e.target.value) })}
            className="h-1.5 flex-1 cursor-pointer accent-seal"
          />
          <div className="flex items-center gap-1 text-[10.5px] text-ink-faint">
            {[0.85, 1.0, 1.15, 1.25, 1.35].map((scale) => (
              <button
                key={scale}
                type="button"
                onClick={() => onChange({ uiFontScale: scale })}
                className={`rounded border px-1.5 py-0.5 transition cursor-pointer ${
                  Math.abs((uiFontScale ?? 1.0) - scale) < 0.02
                    ? 'border-seal bg-seal/10 font-medium text-seal-deep shadow-2xs'
                    : 'border-line bg-card hover:border-seal hover:text-seal'
                }`}
              >
                {Math.round(scale * 100)}%
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Text stroke */}
      <div className="mt-1 border-t border-line/50 pt-2.5 flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[12.5px] font-medium text-ink-strong">{t('Text outline')}</div>
          </div>
          <Switch
            on={Boolean(textStrokeEnabled)}
            onChange={(next) => onChange({ textStrokeEnabled: next })}
            label=""
          />
        </div>

        {textStrokeEnabled && (
          <div className="flex flex-col gap-2.5 rounded-lg border border-line/60 bg-card/40 p-2.5 text-[11.5px]">
            {/* Stroke color picker */}
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-ink-soft shrink-0">{t('Outline color')}：</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={strokeColorDraft}
                  onChange={(e) => onColorPickerChange(e.target.value)}
                  onBlur={() => onCommitStrokeColor(strokeColorDraft)}
                  className="h-6 w-7 cursor-pointer rounded border border-line bg-transparent p-0"
                />
                <input
                  type="text"
                  value={strokeColorDraft}
                  onChange={(e) => onColorPickerChange(e.target.value)}
                  onBlur={() => onCommitStrokeColor(strokeColorDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onCommitStrokeColor(strokeColorDraft)
                  }}
                  className="w-20 rounded border border-line bg-card px-2 py-0.5 font-mono text-[11px] text-ink outline-none focus:border-seal"
                />
                {strokeColorDraft.toLowerCase() !== (textStrokeColor || '#1f1b17').toLowerCase() && (
                  <button
                    type="button"
                    onClick={() => onCommitStrokeColor(strokeColorDraft)}
                    className="rounded bg-seal px-2 py-0.5 text-[10.5px] font-medium text-white shadow-xs transition hover:bg-seal-deep"
                    title={t('Apply now')}
                  >
                    {t('Apply')}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 ml-auto">
                {STROKE_PRESET_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => onCommitStrokeColor(c)}
                    title={c}
                    style={{ backgroundColor: c }}
                    className={`h-4 w-4 rounded-full border transition ${
                      strokeColorDraft.toLowerCase() === c.toLowerCase()
                        ? 'border-seal scale-110 shadow-xs ring-1 ring-seal'
                        : 'border-line/70 opacity-80 hover:opacity-100'
                    }`}
                  />
                ))}
              </div>
            </div>

            {/* Stroke width slider (0.0 - 1.0) */}
            <div className="flex items-center gap-3 border-t border-line/40 pt-2">
              <span className="text-ink-soft shrink-0">{t('Outline width')}：</span>
              <div className="flex flex-1 items-center gap-2.5 max-w-xs">
                <input
                  type="range"
                  min={0.0}
                  max={1.0}
                  step={0.05}
                  value={strokeWidthDraft}
                  onChange={(e) => onStrokeWidthChange(Number(e.target.value))}
                  className="h-1.5 flex-1 cursor-pointer accent-seal"
                />
                <span className="w-12 font-mono text-[11px] font-medium text-seal text-right">
                  {strokeWidthDraft.toFixed(2)}px
                </span>
              </div>
              <div className="flex items-center gap-1 text-[10.5px] text-ink-faint">
                {[0.3, 0.5, 0.8, 1.0].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => onStrokeWidthChange(w)}
                    className={`rounded border px-1.5 py-0.5 transition ${
                      Math.abs(strokeWidthDraft - w) < 0.02
                        ? 'border-seal bg-seal/10 font-medium text-seal-deep shadow-2xs'
                        : 'border-line bg-card hover:border-seal hover:text-seal'
                    }`}
                  >
                    {w.toFixed(1)}px
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Live preview box for font and stroke */}
      <div
        className="rounded-lg border border-line/80 bg-paper/70 p-3 text-center transition select-none"
        style={{
          fontFamily: fontFamily || undefined,
          textShadow: textStrokeEnabled
            ? `-${strokeWidthDraft}px -${strokeWidthDraft}px 0 ${strokeColorDraft}, 0 -${strokeWidthDraft}px 0 ${strokeColorDraft}, ${strokeWidthDraft}px -${strokeWidthDraft}px 0 ${strokeColorDraft}, -${strokeWidthDraft}px 0 0 ${strokeColorDraft}, ${strokeWidthDraft}px 0 0 ${strokeColorDraft}, -${strokeWidthDraft}px ${strokeWidthDraft}px 0 ${strokeColorDraft}, 0 ${strokeWidthDraft}px 0 ${strokeColorDraft}, ${strokeWidthDraft}px ${strokeWidthDraft}px 0 ${strokeColorDraft}`
            : undefined,
        }}
      >
        <div className="text-[14px] font-medium text-ink">
          {t('Paper and ink harmonize, profound thoughts unfold.')} The quick brown fox jumps over the lazy dog.
        </div>
        <div className="mt-1 text-[11px] text-ink-soft">
          {t('Current font')}：{fontFamily || t('System default')}{` · ${t('UI font size')}：${Math.round((uiFontScale ?? 1.0) * 100)}% (${Number(uiFontScale ?? 1.0).toFixed(2)}x)`}
          {textStrokeEnabled &&
            ` · ${t('Hard stroke enabled')} (${strokeWidthDraft.toFixed(2)}px · ${strokeColorDraft})`}
        </div>
      </div>
    </section>
  )
}
