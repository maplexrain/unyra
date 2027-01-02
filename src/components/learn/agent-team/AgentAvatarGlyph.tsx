/**
 * Visual render of an agent avatar (catalog and parsing live in agentAvatars.tsx; the component is
 * its own file — fast-refresh rule: component files export only components): turtle images draw an
 * <img> (imgSize/imgClassName set size and radius), icon avatars draw a lucide icon.
 */

import { createElement, useEffect, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { readUserImage } from '../../../lib/storage'
import { AGENT_AVATAR_ICONS, agentAvatarIcon, agentAvatarImage } from './agentAvatars'

/** External agent avatars live in the user data directory; read back as a data URL. The same path is read once only. */
const USER_AVATAR_CACHE = new Map<string, string | null>()

function isUserAvatarPath(value: string | undefined): value is string {
  return !!value && value.startsWith('agents/')
}

export function AgentAvatarGlyph({
  avatarId,
  fallback,
  size = 17,
  imgSize,
  imgClassName = 'h-10 w-10 rounded-2xl',
  iconClassName,
}: {
  avatarId?: string
  fallback?: LucideIcon
  /** Icon avatar stroke size (lucide size). */
  size?: number
  /** Image avatar side length (px); defaults to size. */
  imgSize?: number
  /** Image style (size and radius decided by the caller; default fills the 40px rounded box). */
  imgClassName?: string
  /** Pass-through style for the icon. */
  iconClassName?: string
}) {
  const [userSrc, setUserSrc] = useState<string | null>(() =>
    isUserAvatarPath(avatarId) ? (USER_AVATAR_CACHE.get(avatarId) ?? null) : null,
  )

  useEffect(() => {
    if (!isUserAvatarPath(avatarId)) {
      setUserSrc(null)
      return
    }
    const cached = USER_AVATAR_CACHE.get(avatarId)
    if (cached !== undefined) {
      setUserSrc(cached)
      return
    }
    let alive = true
    void readUserImage(avatarId).then((url) => {
      if (!alive) return
      USER_AVATAR_CACHE.set(avatarId, url)
      setUserSrc(url)
    })
    return () => {
      alive = false
    }
  }, [avatarId])

  const src = agentAvatarImage(avatarId) ?? userSrc
  if (src) {
    const px = imgSize ?? size
    return (
      <img
        src={src}
        alt=""
        aria-hidden="true"
        draggable={false}
        width={px}
        height={px}
        className={'shrink-0 select-none object-cover ' + imgClassName}
      />
    )
  }
  // Picking the icon type at runtime goes through createElement (react-compiler's static-components rule does not recognize render-time component selection)
  return createElement(agentAvatarIcon(avatarId, fallback ?? AGENT_AVATAR_ICONS.bot), { size, className: iconClassName })
}
