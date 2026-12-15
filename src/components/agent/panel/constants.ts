/**
 * Geometry / duration constants for the '+' menu and the message locate rail.
 *
 * These numbers used to live at the top of AgentPanel mixed in with a pile of state; moved out
 * to a single place so changing a duration or hit-area height does not require reading two
 * thousand lines first.
 */

/** Secondary-menu slide duration, aligned with .moji-slide-* in index.css (the old layer unmounts only after the animation finishes) */
export const MENU_SLIDE_MS = 260
/** Menu exit duration, aligned with .moji-bloom-up-out in index.css (slightly longer; unmount after the animation finishes) */
export const MENU_EXIT_MS = 170

/**
 * Distance between two points on the rail, and also **each item's hit-area height**.
 *
 * Hit areas meet head to tail with no seam (see the rail implementation below): as the mouse
 * travels up and down the rail it never 'falls between' two points, and the preview popover
 * never vanishes halfway. Visually they still read as separate lines because the line is drawn
 * on a pseudo-element and only 3px wide — the remaining dozen pixels are the visible gap, yet
 * they still fall inside the hit area: 'looks separate, feels connected'.
 * 14: points should be dense — any wider a gap and a few messages stretch the whole rail long,
 * and you cannot glance at it to find which line is where; the hit area still has 14px height,
 * so the mouse never misses.
 */
export const RAIL_PITCH = 14
/** Blank space above and below the rail: so a point's hit area does not touch the list edge */
export const RAIL_PAD = 16
/**
 * Below this width the mentor bar does not show the rail.
 * It plus the hit area takes 20px; that little space in a narrow bar should go to the message
 * itself — that is what you actually read.
 */
export const RAIL_MIN_WIDTH = 320
/*
 * Rail horizontal geometry (the three places must change together):
 *
 *   Panel right edge │←12px(right-3)→│ point 12~18px │←6px→│ body right edge (scroll container pr-9 = 36px)
 *
 * In other words: the track is 12px from the panel right edge; the widest point has a 12px
 * right margin and its left side is 6px from the body. If points are made wider or farther from
 * the edge, pr-9 must grow along, otherwise that widest point presses onto the body.
 *
 * Vertical is not in this group: hit-area height is RAIL_PITCH (see above), buttons meet top and
 * bottom with no seam, so the rail reads as broken lines but feels like one continuous bar.
 */

/** How long the jumped-to message flashes (paired with the moji-msg-flash duration in index.css; change one, remember the other) */
export const MSG_FLASH_MS = 1100
/** Upper bound for waiting for 'scroll end': without scrollend (or no scroll this time), wait this long then flash directly */
export const MSG_FLASH_FALLBACK_MS = 700
