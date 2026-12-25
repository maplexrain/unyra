/**
 * Close behavior (global setting): renderer-side entry.
 *
 * The policy itself lives in the main process (global.yaml in appdata, see
 * electron/storage.ts) — the main process is what actually blocks closing, and a second copy
 * on the renderer side would drift sooner or later. This layer does three things:
 * 1. Caches one copy so the current policy reads synchronously when the UI shows it (no await
 *    each time);
 * 2. Writes changes and 'remembered choices from the dialog' back to the main process and
 *    notifies subscribers;
 * 3. Wraps close prompt and tray operations into functions for App and the settings panel.
 */

import { isElectron, native } from './native'
import type { CloseAction, CloseBehavior } from './native'

export type { CloseAction, CloseBehavior }

export const CLOSE_BEHAVIOR_LABEL: Record<CloseBehavior, string> = {
  ask: 'Ask every time',
  close: 'Quit',
  tray: 'Minimize to tray',
}

export const CLOSE_BEHAVIOR_HINT: Record<CloseBehavior, string> = {
  ask: 'Shows a dialog when you click close, choosing to quit or minimize to tray on the spot; the dialog can remember the choice.',
  close: 'Closing quits the app.',
  tray: 'Close keeps the app running in the background: the window docks to the tray; click the tray icon to reopen.',
}

/** The order here is the order shown in the UI */
export const CLOSE_BEHAVIORS: readonly CloseBehavior[] = ['ask', 'close', 'tray']

/** Default 'ask': matches the main process default; do not preset for the user */
let cached: CloseBehavior = 'ask'
const listeners = new Set<(value: CloseBehavior) => void>()

export const closeBehavior = (): CloseBehavior => cached

function publish(value: CloseBehavior): void {
  cached = value
  for (const cb of listeners) cb(value)
}

/** Subscribe to policy changes (e.g. after checking 'do not ask again' in the close dialog); returns the unsubscribe function */
export function onCloseBehaviorChange(cb: (value: CloseBehavior) => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** Read the current policy once from the main process (used when opening the settings panel) */
export async function loadCloseBehavior(): Promise<CloseBehavior> {
  if (!isElectron()) return cached
  try {
    publish(await native().shell.getCloseBehavior())
  } catch {
    // If it cannot be read, keep the cached value: this is not an error worth interrupting the UI for
  }
  return cached
}

/** Change the policy: the value returned after the main process persists it wins */
export async function setCloseBehavior(value: CloseBehavior): Promise<CloseBehavior> {
  if (!isElectron()) return cached
  try {
    publish(await native().shell.setCloseBehavior(value))
  } catch {
    // If it cannot be persisted, keep the old value; the UI must not show an option that did not actually take effect
  }
  return cached
}

/** Answer the close prompt; when remember is true, save this choice as the policy so it is not asked again */
export async function decideClose(action: CloseAction, remember: boolean): Promise<void> {
  if (!isElectron()) return
  try {
    publish((await native().shell.decideClose(action, remember)).behavior)
  } catch {
    // The main process is already exiting: nothing to do
  }
}

/** Dock to tray immediately (the button in the settings panel) */
export function hideToTray(): void {
  if (!isElectron()) return
  native().shell.hideToTray()
}

/** Subscribe to the main process's close prompt (only arrives when the policy is 'ask'); returns the unsubscribe function */
export function onCloseRequested(cb: () => void): () => void {
  if (!isElectron()) return () => {}
  return native().shell.onCloseRequested(cb)
}
