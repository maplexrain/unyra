/**
 * A small bridge between the plugin runtime and the host UI.
 *
 * The plugin API is built at load time, but 'show a toast', 'open a plugin tab', 'show a
 * confirm dialog' can only be done by the host in the React tree. A tiny registry wires the
 * two: App registers the toast and dialog when it mounts, and the top bar plugin button
 * registers page entries; everything clears on unmount.
 *
 * Why not a global event bus: plugin events go through a separate read-only channel
 * (pluginEvents.ts); here we keep only interactions the host UI must carry.
 */

type ToastAction = { label: string; onClick: () => void }
type ToastHost = (message: string, action?: ToastAction) => void

let toastHost: ToastHost | null = null

/** App registers the toast host; returns the cleanup function. */
export function setPluginToastHost(host: ToastHost | null): () => void {
  toastHost = host
  return () => {
    if (toastHost === host) toastHost = null
  }
}

/** Where plugin ui.toast lands; if no host, log to console only, so the plugin does not error. */
export function pluginToast(message: string, action?: ToastAction): void {
  if (toastHost) {
    toastHost(message, action)
    return
  }
  console.info('[plugin:toast]', message)
}

export interface PluginConfirmOptions {
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
}

export interface PluginPromptOptions {
  title: string
  message?: string
  defaultValue?: string
  placeholder?: string
  password?: boolean
  confirmLabel?: string
  cancelLabel?: string
}

export interface PluginDialogHost {
  confirm(opts: PluginConfirmOptions): Promise<boolean>
  prompt(opts: PluginPromptOptions): Promise<string | null>
}

let dialogHost: PluginDialogHost | null = null

/** In-app dialog host registration; returns the cleanup function. */
export function setPluginDialogHost(host: PluginDialogHost | null): () => void {
  dialogHost = host
  return () => {
    if (dialogHost === host) dialogHost = null
  }
}

/** Plugin ui.confirm; without a host it counts as cancel, never silently as confirm. */
export function pluginConfirm(opts: PluginConfirmOptions): Promise<boolean> {
  return dialogHost?.confirm(opts) ?? Promise.resolve(false)
}

/** Plugin ui.prompt; returns null without a host. */
export function pluginPrompt(opts: PluginPromptOptions): Promise<string | null> {
  return dialogHost?.prompt(opts) ?? Promise.resolve(null)
}

type PageOpener = (pluginId: string, pageId?: string) => void

let pageOpener: PageOpener | null = null

/** Top bar plugin button registers page entries; returns the cleanup function. */
export function setPluginPageOpener(opener: PageOpener | null): () => void {
  pageOpener = opener
  return () => {
    if (pageOpener === opener) pageOpener = null
  }
}

/** Where plugin pages.open lands; returns whether a host entry was found. */
export function openPluginPage(pluginId: string, pageId?: string): boolean {
  if (!pageOpener) return false
  pageOpener(pluginId, pageId)
  return true
}
