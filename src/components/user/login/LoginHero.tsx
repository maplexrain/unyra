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
          <span className="login-brand__sub">{t('探索式学习')}</span>
        </div>
      </div>

      <div className="login-pitch">
        <p className="login-tagline">
          <span className="login-tagline__line" style={{ '--i': 0 } as CSSProperties}>
            {t('从一个问题出发，')}
          </span>
          <span className="login-tagline__line" style={{ '--i': 1 } as CSSProperties}>
            {t('把知识连成网。')}
          </span>
        </p>
        <p className="login-sub">
          {t('目标、概念、讲义、练习与课堂，一步步连成属于你的知识网络。')}
        </p>
      </div>

      <LoginConstellation pulse={pulse} />

      <ul className="login-features">
        <li className="login-feature">
          <Bullseye size={13} />
          <span>{t('目标驱动')}</span>
        </li>
        <li className="login-feature">
          <Waypoints size={13} />
          <span>{t('知识网络')}</span>
        </li>
        <li className="login-feature">
          <ShieldCheck size={13} />
          <span>{t('本地优先')}</span>
        </li>
      </ul>
    </section>
  )
}