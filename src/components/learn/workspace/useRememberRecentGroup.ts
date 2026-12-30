/** Remember the most recently opened group chat so topology bootstraps from its bound goal. */
import { useEffect } from 'react'
import type { LearnStore } from '../../../learn/types'
import { recordRecentGroupChat } from '../../../learn/groupBindings'

export function useRememberRecentGroup(
  groupId: string | null,
  open: boolean,
  getLatest: () => LearnStore,
  set: (s: LearnStore) => void,
): void {
  useEffect(() => {
    if (!groupId || !open) return
    const latest = getLatest()
    if (latest.lastGroupChatId === groupId) return
    set(recordRecentGroupChat(latest, groupId))
  }, [groupId, open, getLatest, set])
}
