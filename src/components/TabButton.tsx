/**
 * Tab button: the one in the left navigation of the settings dialog and the super-mentor settings dialog.
 */
import type { LucideIcon } from 'lucide-react'

interface Props {
  icon: LucideIcon
  label: string
  /** Selected state: background and weight change together, the icon recolors as well */
  active: boolean
  onClick: () => void
  /** Right auxiliary badge (e.g. number, status label) */
  badge?: React.ReactNode
}

export default function TabButton({ icon: Icon, label, active, onClick, badge }: Props) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group relative flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-seal/40 ${
        active
          ? 'border border-line-strong/50 bg-card font-semibold text-ink-strong shadow-[0_1px_3px_rgba(0,0,0,0.05)] dark:bg-elevated'
          : 'border border-transparent text-ink-soft hover:border-line/40 hover:bg-line/35 hover:text-ink'
      }`}
    >
      <Icon
        size={15}
        className={`shrink-0 transition-colors ${
          active ? 'text-seal' : 'text-ink-faint group-hover:text-ink'
        }`}
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge !== undefined && (
        <span className="shrink-0 text-[10.5px] tabular-nums">{badge}</span>
      )}
      {active && (
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-seal" />
      )}
    </button>
  )
}
