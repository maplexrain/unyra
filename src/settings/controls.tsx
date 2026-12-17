/**
 * Shared controls for setting module forms (used by both the settings page and chat setting
 * bubbles). Presentational only: values and change callbacks come from each module's form.
 */
import type { ReactNode } from 'react'

export function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-3">
      <span className="shrink-0 text-[12px] text-ink-strong">{label}</span>
      {children}
    </label>
  )
}

export function SettingToggle({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <SettingRow label={label}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-[var(--color-seal,#8a6a4a)]"
      />
    </SettingRow>
  )
}

export function SettingSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: Array<{ value: string; label: string }>
  onChange: (next: string) => void
}) {
  return (
    <SettingRow label={label}>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-w-0 max-w-[62%] rounded-md border border-line bg-paper px-2 py-1 text-[12px] text-ink-strong"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </SettingRow>
  )
}

export function SettingRange({
  label,
  value,
  min,
  max,
  step,
  valueText,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  valueText?: string
  onChange: (next: number) => void
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="flex items-center justify-between text-[12px] text-ink-strong">
        <span>{label}</span>
        <span className="text-ink-soft">{valueText ?? String(value)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[var(--color-seal,#8a6a4a)]"
      />
    </label>
  )
}

export function SettingText({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string
  value: string
  placeholder?: string
  onChange: (next: string) => void
}) {
  return (
    <SettingRow label={label}>
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="min-w-0 max-w-[62%] rounded-md border border-line bg-paper px-2 py-1 text-[12px] text-ink-strong"
      />
    </SettingRow>
  )
}