/**
 * Agent team tab page (the Tab-page host for AgentPanel)
 *
 * Directly hosts the original AgentSlot (tab strip + kept-alive AgentTabPane); all
 * workflows, quick questions and single-mentor conversations converge here.
 */

import { memo, useEffect } from 'react'
import { AgentSlot, type AgentSlotDeps } from '../workspace/AgentSlot'

export interface AgentTeamPageProps {
  active?: boolean
  focused?: boolean
  goalId?: string
  /** The document-area group slot this page belongs to; item delivery opens the side pane in this slot */
  groupId?: string
  /** Whether to persist the collapsed state of the left list / right history pane; pass false when embedded in a temporary host to avoid disturbing the original tabs */
  persistLayout?: boolean
  agentSlotDeps: AgentSlotDeps
}

/**
 * Hidden agent pages do not need to re-render with the learning-area store.
 *
 * Parent (GroupBody) rebuilds agentSlotDeps on every tab switch; without comparing this
 * object's identity, the hidden AgentSlot / GroupChatPanel / AgentRosterSidebar inside
 * display:none would be dragged along and re-rendered wholesale. When active === false,
 * skip directly; wait until it really shows again (active becomes true) and render once
 * with the latest deps.
 */
function sameAgentTeamPage(prev: AgentTeamPageProps, next: AgentTeamPageProps): boolean {
  if (
    prev.active !== next.active ||
    prev.focused !== next.focused ||
    prev.goalId !== next.goalId ||
    prev.groupId !== next.groupId ||
    prev.persistLayout !== next.persistLayout
  ) {
    return false
  }
  // embedded host (active not passed) has unclear semantics; do not freeze
  if (next.active === false) return true
  return prev.agentSlotDeps === next.agentSlotDeps
}

function AgentTeamPage({
  active,
  focused,
  goalId,
  groupId,
  persistLayout,
  agentSlotDeps,
}: AgentTeamPageProps) {
  const isFocused = focused ?? active ?? true

  // Clear any leftover Browse Vim virtual smooth cursor and trail
  useEffect(() => {
    if (!isFocused) return
    const clearVimCursors = () => {
      document
        .querySelectorAll(
          '.moji-browse-virtual-cursor, .moji-browse-cursor-trail, .moji-browse-speed-line',
        )
        .forEach((el) => el.remove())
    }
    clearVimCursors()
    const timer = setTimeout(clearVimCursors, 60)
    return () => {
      clearTimeout(timer)
    }
  }, [isFocused])

  return (
    <div
      data-agent-team-page={isFocused ? 'true' : undefined}
      className="flex h-full w-full flex-col overflow-hidden bg-paper select-text"
    >
      <AgentSlot
        deps={{
          ...agentSlotDeps,
          tabActive: active ?? true,
          ...(goalId ? { tabGoalId: goalId } : {}),
          ...(groupId ? { groupId } : {}),
          ...(persistLayout !== undefined ? { persistLayout } : {}),
        }}
      />
    </div>
  )
}

export default memo(AgentTeamPage, sameAgentTeamPage)
