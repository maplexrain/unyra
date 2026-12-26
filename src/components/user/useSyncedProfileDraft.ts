import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import type { UserProfile } from '../../user/types'

/**
 * Keep a profile draft in sync with writes that happen outside the pane (agent userInfo.setAvatar /
 * userInfo.update). Field-level merge: an external value is adopted only when the draft still holds
 * the previous value, so unsaved local edits in the pane win over incoming writes.
 */
export function useSyncedProfileDraft(
  profile: UserProfile | undefined,
  setDraft: Dispatch<SetStateAction<UserProfile>>,
): void {
  const syncedProfileRef = useRef(profile)
  useEffect(() => {
    const previous = syncedProfileRef.current
    syncedProfileRef.current = profile
    if (!profile || !previous) return
    setDraft((current) => {
      let next: UserProfile | null = null
      for (const key of Object.keys(profile) as (keyof UserProfile)[]) {
        if (previous[key] === profile[key]) continue
        if (current[key] !== previous[key]) continue
        next ??= { ...current }
        const target = next as unknown as Record<string, unknown>
        target[key] = profile[key]
      }
      return next ?? current
    })
  }, [profile, setDraft])
}