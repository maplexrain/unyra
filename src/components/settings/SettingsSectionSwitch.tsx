/**
 * The 'General / Global agents' segmented switch at the top of the settings left bar.
 *
 * The only thing shared by the two panel sets: draw the current section and the switch
 * callback as two buttons in the left bar. Triple-click here still dispatches the developer
 * entry event as before.
 *
 * The second button is called 'Global agents' rather than 'Agents' (user direction,
 * 2026-12-02): it owns cross-agent mechanisms (native file permissions, prompt library,
 * whole-team memory overview), which are separate data and pages from the in-message-list
 * 'single agent settings' bubble; the names must stay distinct on the spot.
 */

import { Settings2, Sparkles } from 'lucide-react'
import { t } from '../../i18n'
import type { SettingsSection } from './section'

export function SettingsSectionSwitch({
  section,
  onChange,
}: {
  section: SettingsSection
  onChange: (section: SettingsSection) => void
}) {
  const items: Array<{ key: SettingsSection; label: string; icon: typeof Settings2 }> = [
    { key: 'general', label: 'General', icon: Settings2 },
    { key: 'agent', label: 'Global agents', icon: Sparkles },
  ]

  return (
    <div
      role="tablist"
      aria-label={t('Settings sections')}
      className="grid shrink-0 grid-cols-2 gap-0.5 rounded-lg border border-line/70 bg-card/55 p-0.5"
      onClick={(e) => {
        if (e.detail >= 3) {
          window.dispatchEvent(new CustomEvent('moji:settings:dev-entry', { detail: section }))
        }
      }}
    >
      {items.map((item) => {
        const active = section === item.key
        const Icon = item.icon
        return (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.key)}
            className={
              'flex h-7 items-center justify-center gap-1 rounded-md text-[11.5px] transition ' +
              (active
                ? 'bg-paper font-semibold text-ink-strong shadow-2xs'
                : 'text-ink-soft hover:bg-card hover:text-ink')
            }
          >
            <Icon size={12} className={active ? 'text-seal' : 'text-ink-faint'} />
            <span>{t(item.label)}</span>
          </button>
        )
      })}
    </div>
  )
}
