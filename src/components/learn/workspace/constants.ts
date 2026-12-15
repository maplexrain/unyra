/*
 * This file owns the two contracts between the study workspace and the outside world: the
 * component's external props shape, and a few dimensional constants (drag thresholds, tween
 * durations, spacing).
 *
 * Constants live here rather than scattered in components: each is read in two places at once
 * (UI class names / inline styles, and drag-time conversion), so splitting them up sooner or
 * later leaves one place forgotten. The 'why this number' for each item is written in its own
 * comment; read it before changing.
 */

import type { SwitchRootResult } from '../../../lib/boot'
import type { User, UserProfile } from '../../../user/types'

export interface Props {
  /** Current user (with profile): the top bar shows avatar and nickname */
  user: User | null
  users?: User[]
  onSelectUser?: (userId: string) => void
  onCreateUser?: (profile?: Partial<UserProfile>, apiKey?: string) => Promise<User> | void
  onUpdateUser?: (userId: string, patch: Partial<UserProfile>) => void
  onDeleteUser?: (userId: string) => void
  /** Switch the user data directory (used by the storage page in settings): swap the whole data set and hand it to the App to reload */
  onRootChanged: (dir?: string) => Promise<SwitchRootResult>
  onOpenUser?: () => void
  onSignOut: () => void
  onToast: (msg: string) => void
  /** Open the update-confirm dialog (rendered by the App; rationale see components/update/UpdateButton) */
  onOpenUpdate: () => void
  /** Open the notice dialog (top bar speaker button; rendered by the App; rationale see components/notice/NoticeDialog) */
  onOpenNotice: () => void
  /** Open the LAN connection dialog (top bar phone button) */
  onOpenLan?: () => void
}

/** Distance of the drag indicator from the divider: hugging the line but not covering it */
export const RESIZE_HINT_GAP = 10

/**
 * Distance (px) from the switch to the window's right edge after the right side bar
 * collapses.
 *
 * While it rides the divider, right = --side-w (it follows the line); after collapse the pane
 * width is 0 and the line is hidden, so computing against 0 would push half the button
 * outside the window. Keeping this little margin plus half the button's own offset leaves the
 * whole button inside the window (see translate-x-1/2 on that button).
 */
export const SIDE_TOGGLE_INSET = 14

/** Tween duration (ms) for collapsing / expanding the right side bar: aligned with lg:duration-300 on that pane, with a little extra headroom */
export const SIDE_ANIM_MS = 320

/**
 * When dragging out of the tab bar, the pointer must cross the bar's bottom edge by this many
 * pixels before 'split at the top' is recognized.
 *
 * Roughly one tab-bar height. The bar sits right above the body, and the top 30% of the body
 * counts as 'top' (see zoneAtPoint in groups) — without this margin, 'trying to reorder
 * within the bar but the hand slips twenty pixels down' would be judged a split (user
 * feedback: a few out of ten tab drags turned into a screen split).
 */
export const SPLIT_TOP_MARGIN = 28

/**
 * Suffix appended to the source view pane's scroll position.
 *
 * The same document can be edited in source view or read in preview; the two scroll positions
 * are **two different things** (halfway through editing in source, switching to preview
 * should land where it was last read). Sharing one pane would make each side pull the other
 * along (see DocScroll in learn/types).
 */
export const SRC_SCROLL_SUFFIX = '#src'
