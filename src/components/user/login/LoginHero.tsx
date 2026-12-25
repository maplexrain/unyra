import type { CSSProperties } from 'react'
import { ShieldCheck, Waypoints } from 'lucide-react'
import Bullseye from '../../Bullseye'
import { t } from '../../../i18n'
import LoginConstellation from './LoginConstellation'
import LoginLogoAnimation from './LoginLogoAnimation'

/**
 * Left column of the login gate: the unboxed, enlarged UNY mark playing its looping snake-arrowhead
 * animation, the "Unyra · 探索式学习" wordmark line, the two-line pitch, the interactive
 * constellation stage, and three quiet value props along the bottom.
 */
export default function LoginHero({ pulse }: { pulse: number }) {
  return (
    <section className="login-hero">
      <div className="login-lockup">
        <LoginLogoAnimation />
        <div className="login-brand">
          <span className="login-brand__name">Unyra</span>
          <span className="login-brand__dot" aria-hidden="true" />
          <span className="login-brand__sub">{t('Exploratory learning')}</span>
        </div>
      </div>

      <div className="login-pitch">
        <p className="login-tagline">
          <span className="login-tagline__line" style={{ '--i': 0 } as CSSProperties}>
            {t('Start from a question,')}
          </span>
          <span className="login-tagline__line" style={{ '--i': 1 } as CSSProperties}>
            {t('and grow a network of knowledge.')}
          </span>
        </p>
        <p className="login-sub">
          {t('Goals, concepts, lecture notes, practice and classroom — step by step they grow into a knowledge network of your own.')}
        </p>
      </div>

      <LoginConstellation pulse={pulse} />

      <ul className="login-features">
        <li className="login-feature">
          <Bullseye size={13} />
          <span>{t('Goal-driven')}</span>
        </li>
        <li className="login-feature">
          <Waypoints size={13} />
          <span>{t('Knowledge network')}</span>
        </li>
        <li className="login-feature">
          <ShieldCheck size={13} />
          <span>{t('Local-first')}</span>
        </li>
      </ul>
    </section>
  )
}