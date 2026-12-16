/**
 * Web tab ⇄ host keyboard channel (renderer side).
 *
 * When focus is inside <webview>, keys are swallowed by the guest process and the host window
 * never receives a keydown, so shortcuts for save, close tab, explorer and command palette all
 * go silent in web tabs. The channel has two halves:
 *
 * 1. **Upstream (what to forward)**: push the bindings that are **currently actually registered**
 *    in the shortcut module (`forwardableCombos`) to the main process; re-pushed when the user
 *    rebinds or a feature attaches / detaches its listener. The main process pushes this table to
 *    every web guest's preload, which compares synchronously at the capture phase and
 *    `preventDefault`s (the page never sees the key), reporting the combo back. There is no
 *    hard-coded whitelist in the main process. Copy / paste / select-all combos cannot enter the
 *    binding table (the shortcut module's occupancy table blocks them), so the web page's own
 *    editing keys are not stolen.
 *
 * 2. **Downstream (what to do after press)**: the main process sends the full combo (including
 *    Ctrl/Alt/Shift/Win) back; here we **invoke the shortcut module directly by combo**
 *    (`fireShortcut` / `releaseShortcut`), no synthetic DOM events. The synthetic-event version
 *    looked more 'generic', but bet on three more things: whether the synthetic target is right,
 *    whether the bubble path reaches the window capture listener, and whether some intermediate
 *    listener swallows the event — any one wrong and it shows as 'nothing happens in the host, no
 *    error at all', which is exactly where this feature kept failing. Direct dispatch only bets
 *    on the combo string matching, and that one is pinned by tests (tests/keyForwardDefaults).
 *
 * 3. **Double taps of bare modifiers** (Shift / Ctrl) are not in this table — they are not
 *    combos, and go through semantic messages: the guest counts a genuine double tap, reports it
 *    up, and src/lib/doubleMod hands it to the original consumer.
 */

import { isElectron, native } from '../../../lib/native'
import { fireDoubleMod } from '../../../lib/doubleMod'
import {
  fireShortcut,
  forwardableCombos,
  releaseAllShortcuts,
  releaseShortcut,
  subscribeShortcutBindings,
} from '../../../lib/shortcuts'

/** Attach the channel and return the teardown function (mount once at the host-workspace level). */
export function attachGuestKeyBridge(): () => void {
  if (!isElectron()) return () => {}
  const browser = native().browser
  const push = (): void => {
    browser.setForwardKeys(forwardableCombos())
  }
  push()
  const offBindings = subscribeShortcutBindings(push)
  const offKey = browser.onGuestKey((p) => {
    const combo = { key: p.key, ctrl: p.ctrl, alt: p.alt, shift: p.shift, meta: p.meta }
    if (p.type === 'keyup') releaseShortcut(combo)
    else fireShortcut(combo)
  })
  const offDoubleMod = browser.onGuestDoubleMod((kind) => fireDoubleMod(kind))
  const offReset = browser.onGuestResetKeys(() => releaseAllShortcuts())
  return () => {
    offBindings()
    offKey()
    offDoubleMod()
    offReset()
  }
}
