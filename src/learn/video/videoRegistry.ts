/**
 * Audio control registry for video tabs (same pattern as learn/web/webviewRegistry): the
 * player registers its mute control under the **tab id**, and the quick mute button on the tab
 * bar reads / writes the same one across components.
 *
 * The single source of mute state lives in the player (its own button, localStorage
 * persistence, and the property-sync effect all follow it) — the tab button must go through
 * `setMuted` instead of mutating the element directly, otherwise the next stream change /
 * volume adjustment gets reverted by the player's sync effect.
 */

export interface VideoAudioControl {
  /** Whether muted right now (the player's own state, including the persisted value it restored at startup) */
  getMuted: () => boolean
  /** Write mute: through the player's own state, so icon / player button / persistence stay one copy */
  setMuted: (muted: boolean) => void
  /** Main <video> element; null while the stream has not resolved yet */
  element: HTMLVideoElement | null
}

const controls = new Map<string, VideoAudioControl>()
const subs = new Set<() => void>()

/** Registered when the player mounts / unmounts: null = unregister */
export function registerVideoAudio(tabId: string, ctrl: VideoAudioControl | null): void {
  if (ctrl) controls.set(tabId, ctrl)
  else controls.delete(tabId)
  for (const fn of subs) fn()
}

export function videoAudioOf(tabId: string): VideoAudioControl | undefined {
  return controls.get(tabId)
}

/** Registry changed (player mounted / unmounted): the tab button shows or hides accordingly */
export function subscribeVideoAudio(fn: () => void): () => void {
  subs.add(fn)
  return () => {
    subs.delete(fn)
  }
}
