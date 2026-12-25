/**
 * App mark: a folded ribbon (triangular head + 'U'-shaped fold-back + rounded vertical stroke
 * finish), **inline SVG**.
 *
 * Why inline instead of pasting public/logo.png: colors are baked into a bitmap, while this
 * mark must follow the theme; inline makes the color go through CSS `color` (see `.moji-logo`
 * in styles/theme.css), one image covers every theme, and a 256² PNG does not have to be
 * resampled for a 20px top bar (the stroke would blur).
 *
 * There is a single color source: `currentColor`. The four gradients below are all its light /
 * dark derivatives (color-mix shifts currentColor lighter or darker), so 'the theme accent
 * changed' needs no code here — CSS gives one color and the whole mark follows.
 *
 * Size definition: `size` is the **height**; width is computed from the original ratio
 * (440:270 ≈ 1.63) — this mark is a wide wordmark; stuffed into a square it would shrink too
 * small. Where a square is needed (badge baseplate like the about page), the caller sets height
 * and frees the width, see the baseplate in LoginPage / AboutPanel.
 *
 * Paths share the source with public/logo.svg: that file is the design source and adds a
 * 'square canvas + centered blank' layer (npm run icons rasterizes it into the favicon /
 * notification logo.png, the rounded-corner baseplate logo-badge.png for taskbar / tray, and
 * the installer icon; lib/appIcon then replaces the default seal red with the current accent on
 * the shell icon); this file uses the original coordinates without blank. Keep both in sync when
 * the shape changes.
 */

import { t } from '../i18n'

/** Original canvas (viewBox, see the 'original' note in public/logo.svg): the aspect ratio is this mark's intrinsic proportion */
const MARK = { x: 80, y: 65, w: 440, h: 270 } as const

/** Ink is currentColor; mix pct toward white (lighten) or black (darken) to get another shade of the same hue */
const mix = (pct: number, toward: '#fff' | '#000') => `color-mix(in srgb, currentColor ${pct}%, ${toward})`

export default function Logo({ size = 36 }: { size?: number }) {
  const width = Math.round((size * MARK.w) / MARK.h)
  return (
    <svg
      viewBox={`${MARK.x} ${MARK.y} ${MARK.w} ${MARK.h}`}
      width={width}
      height={size}
      role="img"
      aria-label={t('Unyra logo')}
      className="moji-logo shrink-0 select-none"
    >
      {/* defs ids would duplicate when multiple instances coexist (top bar + empty state), but the four gradient definitions are identical; url(#…) resolves to the same color whichever one — so no useId for this. */}
      <defs>
        {/* Main ribbon: start slightly light → middle original color → end darkened */}
        <linearGradient id="uny-ribbon-grad" x1="120" y1="90" x2="460" y2="305" gradientUnits="userSpaceOnUse">
          <stop offset="0%" style={{ stopColor: mix(66, '#fff') }} />
          <stop offset="45%" style={{ stopColor: 'currentColor' }} />
          <stop offset="100%" style={{ stopColor: mix(74, '#000') }} />
        </linearGradient>
        {/* Triangular head: the brightest stroke of the whole mark, still the same hue */}
        <linearGradient id="uny-head-grad" x1="148" y1="86" x2="148" y2="144" gradientUnits="userSpaceOnUse">
          <stop offset="0%" style={{ stopColor: mix(58, '#fff') }} />
          <stop offset="100%" style={{ stopColor: mix(84, '#fff') }} />
        </linearGradient>
        {/* Closing vertical stroke: base color → slightly darker */}
        <linearGradient id="uny-ycap-grad" x1="456" y1="114" x2="456" y2="195" gradientUnits="userSpaceOnUse">
          <stop offset="0%" style={{ stopColor: 'currentColor' }} />
          <stop offset="100%" style={{ stopColor: mix(80, '#000') }} />
        </linearGradient>
        {/* Shadow inside the fold: pure black with alpha, no hue mixed in; under any theme it only reads as 'folded in here' */}
        <linearGradient id="uny-fold-shadow" x1="230" y1="122" x2="326" y2="248" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#000" stopOpacity={0.34} />
          <stop offset="50%" stopColor="#000" stopOpacity={0.14} />
          <stop offset="100%" stopColor="#000" stopOpacity={0} />
        </linearGradient>
      </defs>
      {/* The vertical stroke: rounded closing cap */}
      <path d="M 456 188 L 456 122" fill="none" stroke="url(#uny-ycap-grad)" strokeWidth="36" strokeLinecap="butt" />
      {/* Main ribbon: one in and one out fold, width 36, same definition as the head triangle */}
      <path
        d="M 324 292 C 338 300, 356 304, 378 304 C 424 304, 456 276, 456 236 L 456 188 A 30 30 0 0 1 396 188 L 396 148 A 30 30 0 0 0 336 148 L 336 230 C 336 248, 324 254, 315 236 L 261 132 C 250 112, 226 116, 226 142 L 226 222 A 39 39 0 0 1 148 222 L 148 134"
        fill="none"
        stroke="url(#uny-ribbon-grad)"
        strokeWidth="36"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Shadow inside the fold: only this makes 'the ribbon folded over' readable */}
      <path
        d="M 244 123 C 251 122, 257 125, 261 132 L 315 236 C 321 248, 329 250, 334 242"
        fill="none"
        stroke="url(#uny-fold-shadow)"
        strokeWidth="36"
        strokeLinecap="butt"
        strokeLinejoin="round"
      />
      {/* Top triangular head (start stroke) */}
      <polygon points="148,88 115,144 181,144" fill="url(#uny-head-grad)" />
    </svg>
  )
}
