/*
 * This file owns **one persistent tutor tab panel** (the memoized Agent panel host container).
 *
 * Why memoized: switching tabs in the document area updates the top-level store; without isolation,
 * every AgentPanel hidden in the background and every one with no chat change would be forced into a
 * full re-render (re-parsing message Markdown, KaTeX formulas and the locate-bar measurement).
 * A custom sameAgentTabPane comparison isolates the tutor bar re-render from document-area tab
 * switching entirely.
 */

import { memo, useState, type ComponentProps } from 'react'
import AgentPanel from '../../agent/AgentPanel'

export type AgentPanelProps = ComponentProps<typeof AgentPanel>

export interface AgentTabPaneProps extends AgentPanelProps {
  tabKey: string
}

function sameAgentTabPane(prev: AgentTabPaneProps, next: AgentTabPaneProps): boolean {
  // 1. Re-render when active state or tab key changes.
  if (prev.active !== next.active || prev.tabKey !== next.tabKey) return false

  // 2. Hidden (!next.active) tabs: redraw only on changes to core state that affect background running.
  if (!next.active) {
    return (
      prev.running === next.running &&
      prev.streaming === next.streaming &&
      prev.conversation === next.conversation
    )
  }

  // 3. The active tab (next.active):
  // re-render only when its core data or config actually changes, so unrelated top-level re-renders such as document-area tab switching do not propagate in.
  return (
    prev.conversation === next.conversation &&
    prev.streaming === next.streaming &&
    prev.streamingMessageId === next.streamingMessageId &&
    prev.running === next.running &&
    prev.hasKey === next.hasKey &&
    prev.providerLabel === next.providerLabel &&
    prev.vision === next.vision &&
    prev.tps === next.tps &&
    prev.liveUsage === next.liveUsage &&
    // Waiting queue (the block above the input box): an entry enqueued, withdrawn, or dispatched must be drawn on the spot.
    // The queue is stored per session; an untouched session's array keeps the same reference, so this does not misfire on other tabs.
    prev.queue === next.queue &&
    // work session (the block above the input box): session, live stream and current view changes must be drawn on the spot.
    prev.work === next.work &&
    prev.ask === next.ask &&
    prev.viewWorkId === next.viewWorkId
  )
}

export const AgentTabPane = memo(function AgentTabPane({
  tabKey,
  ...panelProps
}: AgentTabPaneProps) {
  /*
   * Keepalive tabs stay mounted after their first activation, but mounting every hidden pane on
   * initial page mount is expensive: opening a goal's group chat also mounted each of that goal's
   * private agent conversations behind `hidden` (hundreds of MarkdownView / message rows). Defer
   * those panels until they are actually shown once; later switches still keep their state.
   */
  const [mounted, setMounted] = useState(panelProps.active)
  if (panelProps.active && !mounted) setMounted(true)
  if (!mounted) return null
  return (
    <div
      key={tabKey}
      {...(panelProps.active ? { className: 'absolute inset-0 moji-tab-transition' } : { hidden: true })}
    >
      <AgentPanel {...panelProps} />
    </div>
  )
}, sameAgentTabPane)
