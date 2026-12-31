/**
 * App mark: the Unyra logo silhouette (public/logo.svg) used as a CSS alpha mask, filled with a
 * theme-derived accent gradient (styles/brand-logo.css), so it follows the theme accent like the
 * previous inline mark instead of showing fixed indigo artwork. The source keeps its square canvas
 * with transparent margins; the mask is sized/offset to crop the visible mark (geometry in
 * lib/brandLogo), so `size` is the visible height.
 */

import type { CSSProperties } from 'react'
import { t } from '../i18n'
import { BRAND_LOGO_URL } from '../lib/brandLogo'

export default function Logo({ size = 36 }: { size?: number }) {
  return (
    <span
      role="img"
      aria-label={t('Unyra logo')}
      className="moji-logo relative shrink-0 select-none overflow-hidden"
      style={
        {
          '--logo-mark-h': `${size}px`,
          // Inline url() resolves against the document (dist/index.html -> dist/logo.svg), avoiding
          // a relative CSS-asset URL if this declaration lives in the bundled stylesheet.
          WebkitMaskImage: `url(${BRAND_LOGO_URL})`,
          maskImage: `url(${BRAND_LOGO_URL})`,
        } as CSSProperties
      }
    />
  )
}
