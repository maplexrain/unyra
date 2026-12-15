import { t } from '../../../../i18n'

/** Generic section heading for the settings page: title only, no explanatory small print. */
export function SectionHead({ title }: { title: string; hint?: string }) {
  return (
    <div className="mb-2.5">
      <h3 className="text-[13px] font-semibold text-ink-strong">{title}</h3>
    </div>
  )
}

export const selectClass =
  'min-w-0 rounded-lg border border-line bg-card px-2 py-1.5 text-[12px] text-ink-strong outline-none transition hover:border-line-strong focus:border-seal/60'

/** Generic empty state for settings tabs. */
export function EmptyHint({ children }: { children: string }) {
  return (
    <p className="rounded-lg border border-line/70 bg-paper-deep/40 px-3 py-2 text-[11.5px] leading-relaxed text-ink-faint">
      {t(children)}
    </p>
  )
}
