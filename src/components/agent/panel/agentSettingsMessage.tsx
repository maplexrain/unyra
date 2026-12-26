/**
 * Agent settings as a **message** in the channel it was opened from.
 *
 * What the reader asked for here is not a panel: it is one bubble sitting where messages sit, with
 * the same avatar on the left and the same name above the body, closing to nothing when dismissed.
 * So the host builds a render-only `ChannelMessage` carrying `agentSettings` (see
 * `buildAgentSettingsMessage`) and appends it to the list the chat view is drawing; the ordinary
 * message row supplies the avatar, the name and the bubble chrome, and this module supplies the
 * panel body.
 *
 * Three hard rules follow from "it is not really a message":
 * 1. Never written to the learn store — the message exists in the rendered list only, so a reload
 *    or a re-render from disk drops it;
 * 2. Never sent to a model — model history is built from conversation turns, not from this
 *    render-only list entry, and it is never appended to `conversation.channels`;
 * 3. Closing unmounts it — the host clears its open state and the row disappears from the list.
 *
 * One agent at a time, one channel at a time: opening from the group chat puts the bubble in the
 * group chat list, opening from a direct chat puts it in that agent's chat list.
 */
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type TransitionEvent as ReactTransitionEvent,
} from 'react'
import { defaultAgentNameOf, profileOf, resetAgentProfile, updateAgentProfile } from '../../../agent/agentProfile'
import { loadAgentSettings, saveAgentSettings, subscribeAgentSettings } from '../../../agent/settings'
import type { ChannelMessage } from '../../../agent/types'
import type { PromptFileItem } from '../../../learn/ai/promptFiles'
import { GROUP_PEER_ID, groupPeer, peerOf, userPeer } from '../../../learn/roleWork/channels'
import { emptyLearnStore } from '../../../learn/store'
import { liveLearnStore, updateLiveLearnStore } from '../../../learn/store/live'
import type { LearnStore } from '../../../learn/types'
import { t } from '../../../i18n'
import { AgentSettingsView } from '../../learn/agent-team/AgentSettingsView'
import { useMemoryActions } from '../../learn/workspace/useMemoryActions'
import { centerMessageRow } from './messageFocus'

/** Which channel the bubble was opened from; decides which list draws it. */
export type AgentSettingsChannel = 'user' | 'group'

/** Open/close transition length; mirrors `.agent-settings-reveal` in delivery-preview.css. */
export const REVEAL_MS = 320

/**
 * Build the render-only message. `direction: 'out'` + a role sender makes the row draw the agent's
 * avatar and name exactly like any other agent message; the body is empty on purpose so nothing
 * but the settings card shows inside the bubble.
 */
export function buildAgentSettingsMessage(input: {
  agentId: string
  channel: AgentSettingsChannel
  name: string
  goalId?: string
  threadId?: string
}): ChannelMessage {
  const { agentId, channel, name, goalId, threadId } = input
  // peerOf('agent', …) marks the sender as a role: the row then draws that agent's avatar and name
  const from = peerOf('agent', agentId, name)
  // The private chat layer draws only `kind: 'user'` envelopes (agent↔agent handoffs use 'agent'),
  // so the direct-chat bubble must be a plain user-channel message from the agent, else the list
  // filters it out.
  return {
    id: agentSettingsMessageId(agentId),
    kind: channel === 'group' ? 'group' : 'user',
    direction: 'out',
    from,
    to: channel === 'group' ? groupPeer() : userPeer(),
    text: '',
    ts: Date.now(),
    ...(goalId ? { goalId } : {}),
    ...(threadId ? { threadId } : {}),
    agentSettings: { agentId },
  }
}

/** Stable id per agent: reopening the same agent reuses the slot instead of stacking bubbles. */
export function agentSettingsMessageId(agentId: string): string {
  return `agent-settings:${agentId}`
}

/**
 * Line the settings card up with the message list: the card is sized to the list's own viewport
 * (see below), so "centering" is really just making sure the whole card is in view rather than
 * half of it hanging under the last message.
 *
 * Returns whether the row was found. The caller runs this one frame after the row mounts, while
 * the reveal is still collapsed: the row's own top edge is already final then, and the reveal only
 * grows downward, so a second pass after it finishes only has a few pixels to correct.
 */
export function scrollToAgentSettingsMessage(container: HTMLElement | null, agentId: string): boolean {
  if (!container) return false
  const row = container.querySelector<HTMLElement>(`[data-message-id="${agentSettingsMessageId(agentId)}"]`)
  if (!row) return false
  const card = row.querySelector<HTMLElement>('[data-agent-settings-reveal]') ?? row
  centerMessageRow(container, card)
  return true
}

/** The card renderer the host provides; rows call it instead of knowing about stores. */
type CardRenderer = (agentId: string) => ReactNode

const AgentSettingsCardContext = createContext<CardRenderer | null>(null)

export function AgentSettingsCardProvider({
  render,
  children,
}: {
  render: CardRenderer
  children?: ReactNode
}) {
  return <AgentSettingsCardContext.Provider value={render}>{children}</AgentSettingsCardContext.Provider>
}

/**
 * Row-side hook: returns the renderer when the list contains an agent-settings message. Returns
 * null outside a provider so a stray message in a list never crashes a view.
 */
export function useAgentSettingsCardRenderer(): CardRenderer | null {
  return useContext(AgentSettingsCardContext)
}

/** Group messages carry the group peer id; small helper for callers building the bubble. */
export function isGroupPeerId(id: string): boolean {
  return id === GROUP_PEER_ID
}

/**
 * The panel body itself: the agent's nine settings blocks inside the message bubble. Reads the
 * live learn store (memory + goals) the same way other deep chat components do, so it needs no
 * store threading through the message list.
 */
export function AgentSettingsMessageCard({
  agentId,
  onClose,
  onToast,
  onOpenPromptFile,
}: {
  agentId: string
  onClose: () => void
  onToast?: (msg: string) => void
  onOpenPromptFile?: (file: PromptFileItem) => void
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const settings = useSyncExternalStore(subscribeAgentSettings, loadAgentSettings, loadAgentSettings)
  const store: LearnStore = liveLearnStore() ?? emptyLearnStore()
  const profile = profileOf(settings, agentId)
  // Memory writes go through the single commit path (see learn/store/live): read the latest
  // snapshot, transform, hand it back to the mounted useLearnStore instance.
  const memoryActions = useMemoryActions({
    getLatest: () => liveLearnStore() ?? emptyLearnStore(),
    set: (next) => {
      updateLiveLearnStore(() => next)
    },
  })
  const notify = onToast ?? (() => undefined)

  /**
   * Open/close choreography, the same one the in-bubble file preview uses: the reveal wrapper is a
   * 0fr grid that grows to 1fr over 320ms, so the bubble (and its message column) grows from
   * nothing to full width/height instead of popping in. Closing runs the same transition in
   * reverse and only then asks the host to drop the message — the exit animation finishes playing
   * before the component unmounts, it is never cut off mid-flight.
   */
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const closeTimer = useRef<number | null>(null)

  useEffect(() => {
    const raf = requestAnimationFrame(() => setOpen(true))
    return () => cancelAnimationFrame(raf)
  }, [])

  /*
   * Center the card from inside the card as well as through the host's focus prop.
   *
   * The host path can miss: a stale deep-link id may outrank it, or the row may not be registered
   * yet on the frame the focus effect runs. Centering needs the final 80vh height, so the first
   * pass is immediate (the card's top is already final) and the next two follow the 320ms reveal.
   */
  useEffect(() => {
    const root = rootRef.current
    const box = root?.closest<HTMLElement>('[data-message-scroll]')
    if (!root || !box) return
    // Center the whole message row, not just the card: the avatar and name sit above the card and
    // must stay on screen with it.
    const target = root.closest<HTMLElement>('[data-message-id]') ?? root
    const center = () => centerMessageRow(box, target)
    const first = requestAnimationFrame(center)
    const settle = window.setTimeout(center, REVEAL_MS + 20)
    const final = window.setTimeout(center, REVEAL_MS + 400)
    return () => {
      cancelAnimationFrame(first)
      window.clearTimeout(settle)
      window.clearTimeout(final)
    }
  }, [])

  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    },
    [],
  )

  /**
   * Closing needs no scroll choreography any more: the row's centering height and the card's own
   * grid reveal both collapse over the same 320ms (see `[data-agent-settings-row]` in
   * delivery-preview.css), so the list's maximum scrollTop falls smoothly with them and the browser
   * never has to clamp the viewport in a single frame. By the time the host drops the message the
   * row is already zero-height, which makes the removal invisible.
   */
  const requestClose = () => {
    if (closing) return
    setClosing(true)
    setOpen(false)
    // Fallback in case transitionend never fires (reduced motion, detached node, tests): the exit
    // still completes instead of leaving a dead bubble stuck in the list.
    closeTimer.current = window.setTimeout(() => onClose(), REVEAL_MS + 120)
  }

  const onRevealTransitionEnd = (event: ReactTransitionEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return
    if (event.propertyName !== 'grid-template-rows') return
    if (!closing) return
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    closeTimer.current = null
    onClose()
  }

  // Click elsewhere (or Esc) closes it: after the exit animation the host drops the message, so the
  // row leaves the list instead of being hidden. Clicks inside the card do nothing.
  useEffect(() => {
    const onPointerDown = (event: Event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (rootRef.current?.contains(target)) return
      requestClose()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('click', onPointerDown, true)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('click', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  })

  return (
    <div
      ref={rootRef}
      className="agent-settings-reveal"
      data-agent-settings-reveal
      data-open={open ? '1' : '0'}
      onTransitionEnd={onRevealTransitionEnd}
    >
      <div className="agent-settings-reveal-inner">
        <div
          data-agent-settings-message-bubble
          data-agent-id={agentId}
          className="w-full overflow-hidden rounded-lg border border-seal/25 bg-bubble-agent"
        >
          <div className="flex items-center gap-1.5 px-3 pt-2.5 text-[11px]">
            <span className="min-w-0 flex-1 truncate font-medium text-ink-strong">{t('Agent settings')}</span>
            <button
              type="button"
              data-agent-settings-message-close
              onClick={requestClose}
              title={t('Close')}
              aria-label={t('Close')}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-ink-faint transition hover:bg-line/60 hover:text-ink"
            >
              <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                <path
                  d="M6 6l12 12M18 6L6 18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
          <div className="agent-settings-body min-h-0 overflow-x-hidden overflow-y-auto px-3 pb-2.5 pt-1">
            <AgentSettingsView
              agentId={agentId as never}
              profile={profile}
              settings={settings}
              memory={store.memory ?? { personal: {} }}
              goals={store.goals}
              activeGoalId={store.activeGoalId ?? null}
              onMemoryCreate={memoryActions.memoryCreate}
              onMemoryUpdate={memoryActions.memoryUpdate}
              onMemoryDelete={memoryActions.memoryDelete}
              onMemoryClearWork={memoryActions.memoryClearWork}
              onToast={notify}
              onChange={(patch) => {
                updateAgentProfile(agentId, patch)
                notify(t("Saved this agent's settings"))
              }}
              onReset={() => {
                resetAgentProfile(agentId)
                notify(t('Reset to defaults; this agent follows the global settings again'))
              }}
              promptFiles={settings.promptFiles}
              onPromptFilesChange={(next) => saveAgentSettings({ ...settings, promptFiles: next })}
              {...(onOpenPromptFile ? { onOpenPromptFile } : {})}
            />
          </div>
        </div>
      </div>
    </div>
  )
}

/** Display name for the bubble's row (agent's own name, falling back to the built-in default). */
export function agentSettingsDisplayName(agentId: string): string {
  return profileOf(loadAgentSettings(), agentId)?.name?.trim() || defaultAgentNameOf(agentId as never)
}