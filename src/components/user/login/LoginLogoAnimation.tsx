import type { CSSProperties } from 'react'
import { t } from '../../../i18n'
import { BRAND_LOGO_URL } from '../../../lib/brandLogo'

/**
 * Login hero mark: the logo silhouette mask filled with the theme accent gradient (see
 * styles/login.css), with a soft entrance + idle float. Using a mask instead of an <img> lets the
 * mark follow the theme accent; the page controls only the mask crop and animation.
 */
export default function LoginLogoAnimation({ className = '' }: { className?: string }) {
  return (
    <span
      className={`login-logo${className ? ` ${className}` : ''}`}
      role="img"
      aria-label={t('Unyra logo')}
      style={
        {
          WebkitMaskImage: `url(${BRAND_LOGO_URL})`,
          maskImage: `url(${BRAND_LOGO_URL})`,
        } as CSSProperties
      }
    >
      <span className="login-logo__mark" aria-hidden="true" />
    </span>
  )
}
