import { ChartColumn, LogOut, Settings, Terminal, UserCog } from 'lucide-react'
import type { User } from '../../user/types'
import { displayName, localizeProfileOption } from '../../user/profile'
import { useHoverMenu } from '../../lib/hoverMenu'
import { t } from '../../i18n'
import UserAvatar from './UserAvatar'

interface Props {
  user: User | null
  /** Open the user dialog (user list + profile form) */
  onOpenUser: () => void
  /** Open settings (AI / appearance) */
  onOpenSettings: () => void
  /** Open the usage-stats tab (a document-area tab, see kind 'usage' in learn/types) */
  onOpenUsage: () => void
  onSignOut: () => void
  /** Menu item: whether to show 'Users' (no this entry on the login page) */
  showProfile?: boolean
}

/** Delay this long after the pointer leaves before closing: there is a gap between menu and avatar; closing immediately would shut it halfway */
const HOVER_CLOSE_MS = 90
/** Exit duration, aligned with .moji-wipe-corner-out in index.css (slightly longer; unmount after the animation finishes) */
const MENU_EXIT_MS = 160

/**
 * The account entry in the top bar: avatar + nickname, **expands on hover**, closes on leave.
 * The expansion is a block 'wiped' out from the top-right toward bottom-left (see
 * .moji-wipe-corner-* in index.css).
 * Currently only the learning page top bar uses it; showProfile is kept for reuse by pages
 * without a user-management entry.
 */
export default function UserMenu({
  user,
  onOpenUser,
  onOpenSettings,
  onOpenUsage,
  onSignOut,
  showProfile = true,
}: Props) {
  // The popover waits for the exit animation to finish before unmounting, so open state is managed by useHoverMenu (same timing as the other top-bar entries)
  const { open, setOpen, mounted, wrapProps, buttonProps, panelProps } = useHoverMenu({
    closeMs: HOVER_CLOSE_MS,
    exitMs: MENU_EXIT_MS,
    buttonOpens: true,
  })

  return (
    // no-drag: this component sits in the top bar's draggable area. The menu is a popover; every inch of the panel should respond to the pointer,
    // otherwise moving onto the menu becomes a window drag (buttons have a global no-drag fallback, but the panel blank area does not)
    <div className="no-drag relative shrink-0" {...wrapProps}>
      <button
        type="button"
        title={user ? t('{0} · Account', displayName(user.profile)) : t('Account')}
        {...buttonProps}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`group relative flex h-7 items-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 text-[12px] font-medium transition-all duration-150 ${
          open ? 'text-ink' : 'text-ink-soft hover:text-ink'
        }`}
      >
        {user && (
          <div className="shrink-0 overflow-hidden rounded-full ring-1 ring-line-strong/40">
            <UserAvatar profile={user.profile} seed={user.id} size={22} />
          </div>
        )}
        <span className="topbar-user-name hidden max-w-[7.5em] truncate text-[12px] font-medium text-ink-strong sm:inline">
          {user ? displayName(user.profile) : t('Account')}
        </span>
      </button>

      {mounted && (
        <div className="absolute right-0 top-full z-30 pt-1.5">
          <div
            role="menu"
            className={`w-56 rounded-lg border border-line-strong/70 bg-card/95 p-1.5 shadow-2xl backdrop-blur-md ${panelProps.className}`}
          >
            {user && (
              <div className="mb-1 flex items-center gap-2.5 rounded-md border border-line/40 bg-paper/50 p-2.5 dark:bg-paper/30">
                <div className="shrink-0 overflow-hidden rounded-full ring-2 ring-seal/20 shadow-2xs">
                  <UserAvatar profile={user.profile} seed={user.id} size={32} />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-ink-strong">
                    {displayName(user.profile)}
                  </span>
                  {(user.profile.role || user.profile.major) && (
                    <span className="mt-0.5 block truncate text-[10.5px] text-ink-faint">
                      {[localizeProfileOption(user.profile.role), user.profile.major].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-0.5">
              {showProfile && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false)
                    onOpenUser()
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-ink transition-all hover:bg-line/60"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-line/40 text-ink-soft">
                    <UserCog size={13} />
                  </span>
                  <span>{t('User profile')}</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  onOpenSettings()
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-ink transition-all hover:bg-line/60"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-line/40 text-ink-soft">
                  <Settings size={13} />
                </span>
                <span>{t('Settings')}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  onOpenUsage()
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-ink transition-all hover:bg-line/60"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-line/40 text-ink-soft">
                  <ChartColumn size={13} />
                </span>
                <span>{t('Usage')}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  window.dispatchEvent(new CustomEvent('moji:open-tab', { detail: { kind: 'terminal' } }))
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-ink transition-all hover:bg-line/60 cursor-pointer"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-line/40 text-ink-soft">
                  <Terminal size={13} />
                </span>
                <span>{t('Terminal console')}</span>
              </button>

              <div className="my-1 border-t border-line/40" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  onSignOut()
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-ink-soft transition-all hover:bg-warn/10 hover:text-warn-deep"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-line/30 text-ink-faint">
                  <LogOut size={13} />
                </span>
                <span>{t('Sign out')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
