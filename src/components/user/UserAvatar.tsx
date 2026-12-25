import { useEffect, useState } from 'react'
import { avatarColor, displayName, initials } from '../../user/profile'
import { resolveAvatarSrc } from '../../user/avatar'
import type { UserProfile } from '../../user/types'
import { t } from '../../i18n'

interface Props {
  profile: UserProfile
  /** Side length (pixels) */
  size?: number
  /** Stable seed for color derivation (usually the user id), so the same user always gets the same color */
  seed?: string
  className?: string
}

/**
 * User avatar: show the image if present, otherwise generate a text avatar from the first
 * character of the nickname / name. Background color derives from seed; the same user always
 * keeps the same color.
 *
 * The avatar in the profile is now a **URL**, not the image itself (see the avatar field in
 * user/types). External links go straight to `<img>`; the built-in `asset:…` points to a file
 * under `{user}/assets/`, which must be **read** into a data URL before `<img>` can use it — the
 * async read needs a state; if it cannot be read (file deleted, data directory moved), fall back
 * to the text avatar rather than leaving a broken image.
 */
export default function UserAvatar({ profile, size = 28, seed, className = '' }: Props) {
  const px = `${size}px`
  const base = 'shrink-0 overflow-hidden rounded-full select-none'
  const url = profile.avatar

  /**
   * Store the resolution result together with **which address it was resolved from**.
   *
   * That way 'discard the previous face right away when the avatar changes' is a pure check
   * (`resolved.url === url`), instead of first clearing with a synchronous setState in the
   * effect — a synchronous setState triggers an extra render round, and that style makes it hard
   * to tell whether 'clear' or 'read back' arrives last.
   */
  const [resolved, setResolved] = useState<{ url: string; src: string | null } | null>(null)

  useEffect(() => {
    if (!url) return
    let alive = true
    void resolveAvatarSrc(url).then((src) => {
      if (alive) setResolved({ url, src })
    })
    return () => {
      alive = false
    }
  }, [url])

  // Only accept the result for this current address; older results and ones not read back yet are all treated as absent
  const src = resolved && resolved.url === url ? resolved.src : null

  if (src) {
    return (
      <img
        src={src}
        alt={t(displayName(profile, 'Unnamed user'))}
        width={size}
        height={size}
        style={{ width: px, height: px }}
        className={`${base} object-cover ${className}`}
      />
    )
  }

  return (
    <span
      aria-hidden="true"
      title={t(displayName(profile, 'Unnamed user'))}
      style={{
        width: px,
        height: px,
        backgroundColor: avatarColor(seed || displayName(profile, 'moji')),
        fontSize: Math.max(10, Math.round(size * 0.42)),
      }}
      className={`${base} flex items-center justify-center font-medium text-white ${className}`}
    >
      {initials(profile)}
    </span>
  )
}
