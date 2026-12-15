/**
 * Partition constants for the built-in browser: the shared base used by the webSession facade and
 * its submodules.
 */

/**
 * Partition for the built-in browser. The renderer's <webview partition> and this value are
 * **the same string** (the two must match; each side keeps its own copy and the comments point at
 * each other): it forces an isolated partition so the guest can never reach the app's own cookies.
 */
export const WEB_PARTITION = 'persist:web'
