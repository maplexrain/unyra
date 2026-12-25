import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { AlertCircle, ShieldCheck, UserPlus, Users } from 'lucide-react'
import type { User, UserProfile } from '../../user/types'
import { t, useLocale } from '../../i18n'
import LoginHero from './login/LoginHero'
import LoginLanguageMenu from './login/LoginLanguageMenu'
import LoginUserDeck from './login/LoginUserDeck'
import LoginCreateForm from './login/LoginCreateForm'

interface Props {
  users: User[]
  /** Sign in with an existing user */
  onSignIn: (userId: string) => void
  /** Create a new user and sign in (first use goes this way); apiKey is optional, only configured to let the super mentor work */
  onCreate: (profile?: Partial<UserProfile>, apiKey?: string) => void | Promise<unknown>
  /** Hint message (e.g. sign-in failure) */
  hint?: string
}

/** How long the vermilion seal stays on the picked card before sign-in fires */
export const LOGIN_STAMP_MS = 460

type GateMode = 'pick' | 'create'

/**
 * Login page ("启明" redesign): the only reachable page when not signed in.
 *
 * A full-screen editorial split — left, the brand story with a kinetic headline and an interactive
 * knowledge-constellation stage; right, the frosted sign-in gate holding the explorer deck (cards
 * tilt toward the pointer and get stamped with a seal when picked), the new-explorer form and a
 * compact language popover. All existing behaviour is preserved: pick an existing user, create one
 * with an optional API Key, language switching, hint, local-first privacy note.
 */
export default function LoginPage({ users, onSignIn, onCreate, hint }: Props) {
  const [creating, setCreating] = useState(users.length === 0)
  const [stamping, setStamping] = useState<string | null>(null)
  const [pulse, setPulse] = useState(0)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const timerRef = useRef<number | null>(null)
  const locale = useLocale()

  const mode: GateMode = users.length === 0 || creating ? 'create' : 'pick'
  const bumpPulse = () => setPulse((p) => p + 1)

  // Drop a pending sign-in timer if the page goes away during the stamp animation
  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    [],
  )

  const cancelStamp = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setStamping(null)
  }

  const switchMode = (next: GateMode) => {
    if (stamping) cancelStamp()
    setCreating(next === 'create')
  }

  const handlePick = (userId: string) => {
    if (stamping) return
    setStamping(userId)
    bumpPulse()
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      onSignIn(userId)
    }, LOGIN_STAMP_MS)
  }

  // Pointer parallax for the ambient blobs, dot grid and hero stage
  const handleRootMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = rootRef.current
    if (!el) return
    const w = window.innerWidth || 1
    const h = window.innerHeight || 1
    el.style.setProperty('--login-px', ((e.clientX / w - 0.5) * 2).toFixed(3))
    el.style.setProperty('--login-py', ((e.clientY / h - 0.5) * 2).toFixed(3))
  }

  const handleRootLeave = () => {
    rootRef.current?.style.setProperty('--login-px', '0')
    rootRef.current?.style.setProperty('--login-py', '0')
  }

  // Cursor spotlight tracing the gate border
  const handleGateMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    if (!r.width || !r.height) return
    e.currentTarget.style.setProperty('--lx', `${(e.clientX - r.left).toFixed(1)}px`)
    e.currentTarget.style.setProperty('--ly', `${(e.clientY - r.top).toFixed(1)}px`)
  }

  return (
    <div
      ref={rootRef}
      className="login-root"
      lang={locale}
      onPointerMove={handleRootMove}
      onPointerLeave={handleRootLeave}
    >
      {/* Ambience: drifting ink/warn blobs, graph-paper dot grid, paper grain */}
      <div className="login-ambience" aria-hidden="true">
        <div className="login-blob login-blob--a" />
        <div className="login-blob login-blob--b" />
        <div className="login-grid" />
        <div className="login-grain" />
      </div>

      <div className="login-shell">
        <LoginHero pulse={pulse} />

        <div className="login-gate-wrap">
          <div className="login-gate" onPointerMove={handleGateMove}>
            <div className="login-gate__head">
              <div className="login-gate__title">
                <h2 className="login-gate__h">{t('Enter Unyra')}</h2>
                <p className="login-gate__sub">
                  {t('Pick an explorer to continue, or start a new journey.')}
                </p>
              </div>
              <LoginLanguageMenu />
            </div>

            {hint && (
              <div role="alert" className="login-hint">
                <AlertCircle size={14} className="login-hint__icon" />
                <span>{hint}</span>
              </div>
            )}

            {users.length > 0 && (
              <div className="login-seg" role="tablist" aria-label={t('Sign-in method')}>
                <span
                  className={`login-seg__thumb${mode === 'create' ? ' is-create' : ''}`}
                  aria-hidden="true"
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'pick'}
                  className={`login-seg__btn${mode === 'pick' ? ' is-active' : ''}`}
                  onClick={() => switchMode('pick')}
                >
                  <Users size={13} />
                  <span>{t('Choose existing user')}</span>
                  <span className="login-seg__count">{users.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'create'}
                  className={`login-seg__btn${mode === 'create' ? ' is-active' : ''}`}
                  onClick={() => switchMode('create')}
                >
                  <UserPlus size={13} />
                  <span>{t('New explorer')}</span>
                </button>
              </div>
            )}

            {/* Re-keyed per mode so the slide-in replays on every switch */}
            <div key={mode} className="login-panel">
              {mode === 'pick' ? (
                <LoginUserDeck
                  users={users}
                  stampingId={stamping}
                  onPick={handlePick}
                  onCreate={() => switchMode('create')}
                  onHover={bumpPulse}
                />
              ) : (
                <LoginCreateForm
                  hasUsers={users.length > 0}
                  onCreate={onCreate}
                  onBack={() => switchMode('pick')}
                />
              )}
            </div>

            <div className="login-privacy">
              <ShieldCheck size={13} />
              <span>
                {t('Local accounts for now: users and data are saved only in this browser and never uploaded.')}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}