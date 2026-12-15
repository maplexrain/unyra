/**
 * What this file owns: accessor functions for the "real filesystem" and "controlled process"
 * channels on the host native bridge (window.mojiNative). Originally inlined in api.ts's
 * buildApi and shared by the files.* / process.* groups; lifted out for module-level reuse. It
 * only probes the bridge, holds no snapshot, returns null when there is no bridge, and each
 * api supplies its own mock fallback.
 */

/** Get the real filesystem channel injected by the host (used by files.*) */
export const getNativeFiles = () => {
  if (typeof window !== 'undefined') {
    if (window.mojiNative?.files) return window.mojiNative.files
    if (window.mojiNative?.base?.files) return window.mojiNative.base.files
  }
  return null
}

/** Get the controlled-process channel injected by the host (used by process.*) */
export const getNativeProcess = () => {
  if (typeof window !== 'undefined') {
    if (window.mojiNative?.process) return window.mojiNative.process
    if (window.mojiNative?.base?.process) return window.mojiNative.base.process
  }
  return null
}

/** Get the MCP client bridge injected by the host (used by mcp.*): connection reuse and JSON-RPC both happen on the main-process side */
export const getNativeMcp = () => {
  if (typeof window !== 'undefined') {
    if (window.mojiNative?.mcp) return window.mojiNative.mcp
    if (window.mojiNative?.base?.mcp) return window.mojiNative.base.mcp
  }
  return null
}
