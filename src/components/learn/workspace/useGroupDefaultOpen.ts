/**
 * Default channel for the agent page: group chat.
 *
 * The component's initial groupOpen only looks at the active tab at mount: entering directly
 * from the work tab starts on work; otherwise the page opens in group chat. Switching the active
 * tab after mount (an external host waking another session, a running ask coming back, etc.)
 * exits group chat so it does not cover content still awaiting processing.
 *
 * Split into its own hook to stay within AgentSlot's file-size limit; behavior is unchanged.
 */
import { useEffect, useRef, useState } from 'react'
import type { AgentTabRef } from '../../../learn/types'

export function useGroupDefaultOpen(
  activeAgentTab: AgentTabRef | null,
  activeAgentTabId: string | null,
): [boolean, (open: boolean) => void] {
  // An open direct conversation tab (private/group-used) keeps its chat visible on reload;
  // otherwise entering the agent page defaults to group chat (work tabs stay on work).
  const [groupOpen, setGroupOpen] = useState(() => activeAgentTab?.kind !== 'work' && activeAgentTab?.kind !== 'conv')
  const lastAgentTabIdRef = useRef(activeAgentTabId)
  useEffect(() => {
    if (lastAgentTabIdRef.current === activeAgentTabId) return
    lastAgentTabIdRef.current = activeAgentTabId
    setGroupOpen(false)
  }, [activeAgentTabId])
  return [groupOpen, setGroupOpen]
}
