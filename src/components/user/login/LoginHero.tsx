import type { CSSProperties } from 'react'
import { ShieldCheck, Waypoints } from 'lucide-react'
import Bullseye from '../../Bullseye'
import Logo from '../../Logo'
import { t } from '../../../i18n'
import LoginConstellation from './LoginConstellation'

/**
 * Left column of the login gate: brand lock, kinetic "归一" headline (characters drift up from a
 * blur, the vermilion seal stamps in last, a hairline rule draws itself), the two-line pitch, the
 * interactive constellation stage, and three quiet value props along the bottom.
 */
export default function LoginHero({ pulse }: { pulse: number }) {
  return (
    <section className="login-hero">
      <div className="login-brand">
        <span className="login-brand__mark">
          <Logo size={24} />
        </span>
        <span className="login-brand__text">
          <span className="login-brand__name">Unyra</span>
          <span className="login-brand__sub">{t('探索式学习')}</span>
        </span>
      </div>

      <div className="login-headline-wrap">
        <h1 className="login-headline">
          {t('归一')
            .split('')
            .map((ch, i) => (
              <span
                key={`${ch}-${i}`}
                className="login-headline__ch"
                style={{ '--i': i } as CSSProperties}
              >
                {ch}
              </span>
            ))}
          <span className="login-headline__stamp" aria-hidden="true">
            归
          </span>
        </h1>
        <span className="login-headline__rule" aria-hidden="true" />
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