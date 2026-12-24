/**
 * Host layer for the settings page.
 *
 * Mounts only the settings page currently shown (including the outgoing one for the length of
 * the app-page slide, see AppPageStage): it unmounts when hidden, instead of letting
 * SettingsPanel / appearance settings re-render on every store update inside display:none.
 * Settings pages and drafts persist to localStorage, and reopening restores the saved state;
 * not preserving scroll position is the trade-off.
 */
import type { LearnTab } from '../../../learn/types'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { SettingsPage } from '../../settings/SettingsPage'

export function SettingsTabLayer({
  tabs,
  activeId,
  ctx,
}: {
  tabs: LearnTab[]
  activeId: string | null
  ctx: GroupBodyCtx
}) {
  const tab = tabs.find((t) => t.id === activeId)
  if (!tab) return null
  return (
    <div
      key={tab.id}
      className="absolute inset-0 z-10 flex min-h-0 min-w-0"
    >
      <SettingsPage ctx={ctx} />
    </div>
  )
}
