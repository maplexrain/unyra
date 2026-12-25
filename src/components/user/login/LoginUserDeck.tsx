import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react'
import { ArrowRight, Plus } from 'lucide-react'
import type { User } from '../../../user/types'
import { displayName, localizeProfileOption } from '../../../user/profile'
import UserAvatar from '../UserAvatar'
import { t } from '../../../i18n'

interface Props {
  users: User[]
  /** Id of the explorer currently being stamped; every card locks while it is set */
  stampingId: string | null
  onPick: (userId: string) => void
  onCreate: () => void
  /** Fired when the pointer enters an explorer card (the hero stage pulses in reply) */
  onHover?: () => void
}

/**
 * Explorer deck: a two-column grid of glass cards. Each card tilts toward the pointer (CSS custom
 * properties consumed by `.login-user`) with a tracking sheen, and shows a vermilion seal while
 * `stampingId` matches. The dashed "new explorer" card caps the grid.
 */
export default function LoginUserDeck({ users, stampingId, onPick, onCreate, onHover }: Props) {
  const locked = stampingId !== null
  const handleEnter = () => onHover?.()

  const handleMove = (e: ReactMouseEvent<HTMLButtonElement>) => {
    const el = e.currentTarget
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) return
    const px = (e.clientX - r.left) / r.width
    const py = (e.clientY - r.top) / r.height
    el.style.setProperty('--ry', `${((px - 0.5) * 10).toFixed(2)}deg`)
    el.style.setProperty('--rx', `${((0.5 - py) * 8).toFixed(2)}deg`)
    el.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`)
    el.style.setProperty('--my', `${(py * 100).toFixed(1)}%`)
  }

  const handleLeave = (e: ReactMouseEvent<HTMLButtonElement>) => {
    const el = e.currentTarget
    el.style.removeProperty('--ry')
    el.style.removeProperty('--rx')
    el.style.removeProperty('--mx')
    el.style.removeProperty('--my')
  }

  return (
    <div className="login-deck">
      <div className="login-deck__label">
        <span>{t('Pick a user to sign in')}</span>
        <span className="login-deck__rule" />
      </div>

      <div className="login-deck__grid">
        {users.map((u, i) => {
          const sub = [localizeProfileOption(u.profile.role), u.profile.major]
            .filter(Boolean)
            .join(' · ')
          const stamping = stampingId === u.id
          return (
            <div key={u.id} className="login-user-cell" style={{ '--i': i } as CSSProperties}>
              <button
                type="button"
                className={`login-user${stamping ? ' is-stamping' : ''}`}
                disabled={locked && !stamping}
                aria-busy={stamping}
                onClick={() => onPick(u.id)}
                onMouseEnter={handleEnter}
                onMouseMove={handleMove}
                onMouseLeave={handleLeave}
              >
                <span className="login-user__avatar">
                  <UserAvatar profile={u.profile} seed={u.id} size={38} />
                </span>
                <span className="login-user__meta">
                  <span className="login-user__name">{displayName(u.profile)}</span>
                  <span className="login-user__sub">{sub || t('Explorer')}</span>
                </span>
                <span className="login-user__go" aria-hidden="true">
                  <ArrowRight size={13} />
                </span>
                {stamping && (
                  <span className="login-user__stamp" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                      <polygon points="12,2.5 3,20.5 21,20.5" fill="currentColor" />
                    </svg>
                  </span>
                )}
              </button>
            </div>
          )
        })}

        <div
          className="login-user-cell"
          style={{ '--i': users.length } as CSSProperties}
        >
          <button
            type="button"
            className="login-user login-user--new"
            disabled={locked}
            onClick={onCreate}
            onMouseMove={handleMove}
            onMouseLeave={handleLeave}
          >
            <span className="login-user__plus" aria-hidden="true">
              <Plus size={18} />
            </span>
            <span className="login-user__meta">
              <span className="login-user__name">{t('New user')}</span>
            </span>
          </button>
        </div>
      </div>
    </div>
  )
}