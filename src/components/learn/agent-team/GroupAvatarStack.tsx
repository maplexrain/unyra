/**
 * Group chat avatar: stacks several agent avatar cards instead of a generic 'group' icon.
 *
 * At most three cards, slightly rotated and overlapping left/center/right. This gives group
 * chats the same concrete 'who is in here' feel as direct chats, without crowding the 60px
 * entry to show everyone. A custom uploaded group avatar replaces the stack everywhere.
 */
import { useEffect, useState } from 'react'
import { Users } from 'lucide-react'
import { readUserImage } from '../../../lib/storage'
import type { AgentTeamMode } from './conversationList'
import { AgentAvatarGlyph } from './AgentAvatarGlyph'
import { AGENT_ROSTER_META } from './agentRoster'

export interface GroupAvatarAgent {
  id: AgentTeamMode
  name?: string
  avatarId?: string
}

const GROUP_AVATAR_CACHE = new Map<string, string | null>()

function useGroupAvatarImage(rel: string | undefined): string | null {
  const [loaded, setLoaded] = useState<Record<string, string | null>>({})
  useEffect(() => {
    if (!rel || GROUP_AVATAR_CACHE.has(rel)) return
    let alive = true
    void readUserImage(rel).then((url) => {
      if (!alive) return
      GROUP_AVATAR_CACHE.set(rel, url)
      setLoaded((prev) => ({ ...prev, [rel]: url }))
    })
    return () => {
      alive = false
    }
  }, [rel])
  if (!rel) return null
  const cached = GROUP_AVATAR_CACHE.get(rel)
  return cached !== undefined ? cached : (loaded[rel] ?? null)
}

export function GroupAvatarStack({
  agents,
  size = 60,
  avatar,
  className = '',
}: {
  agents: readonly GroupAvatarAgent[]
  /** Side length of the avatar placeholder; cards scale proportionally */
  size?: number
  /** Uploaded group avatar path; when readable it replaces the stacked cards */
  avatar?: string
  className?: string
}) {
  const custom = useGroupAvatarImage(avatar)
  if (custom) {
    return (
      <img
        src={custom}
        alt=""
        aria-hidden="true"
        draggable={false}
        width={size}
        height={size}
        className={'shrink-0 select-none rounded-2xl border border-line/70 object-cover shadow-[0_4px_14px_rgba(31,27,23,0.14)] ' + className}
        style={{ width: size, height: size }}
      />
    )
  }
  const picked = agents.slice(0, 3)
  if (!picked.length) {
    return (
      <span
        className={
          'flex shrink-0 items-center justify-center rounded-2xl border border-line/70 bg-card/70 text-ink-soft ' +
          className
        }
        style={{ width: size, height: size }}
      >
        <Users size={Math.round(size * 0.36)} />
      </span>
    )
  }
  const cardW = Math.round(size * 0.62)
  const cardH = Math.round(size * 0.82)
  const gap = picked.length > 1 ? (size - cardW) / (picked.length - 1) : 0
  return (
    <span
      className={'relative inline-flex shrink-0 items-center justify-center ' + className}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {picked.map((agent, i) => {
        const meta = AGENT_ROSTER_META[agent.id]
        const rotate = (i - (picked.length - 1) / 2) * 9
        return (
          <span
            key={agent.id}
            title={agent.name}
            className={
              'absolute top-1/2 flex items-center justify-center overflow-hidden rounded-xl border border-line/80 bg-card shadow-[0_4px_14px_rgba(31,27,23,0.14)] ' +
              (meta?.avatarClass ?? 'text-ink-soft')
            }
            style={{
              width: cardW,
              height: cardH,
              left: picked.length === 1 ? (size - cardW) / 2 : i * gap,
              transform: `translateY(-50%) rotate(${rotate}deg)`,
              zIndex: i + 1,
            }}
          >
            <AgentAvatarGlyph
              avatarId={agent.avatarId}
              fallback={meta?.fallbackIcon ?? Users}
              size={Math.round(cardW * 0.5)}
              imgSize={cardW}
              imgClassName="h-full w-full rounded-lg"
            />
          </span>
        )
      })}
    </span>
  )
}
