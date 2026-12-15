/**
 * The slot for 'move the cursor into the address bar' (the landing point of Ctrl+L, see
 * web.newTab in lib/shortcuts).
 *
 * The address bar lives in WebToolbar while the shortcut handler lives in LearnWorkspace,
 * with several layers of props between them — passed through a module-level slot (same
 * technique as OutlineHandle in lib/outline): the toolbar mounts it on attach and unmounts
 * on detach; the learning area just fires the request.
 */
let slot: (() => void) | null = null

export function setAddressFocus(fn: (() => void) | null): void {
  slot = fn
}

export function focusWebAddress(): void {
  slot?.()
}
