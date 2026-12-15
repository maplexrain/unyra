/**
 * This file owns the IPC contract for the **attachments / web fetching** channel group: attachment
 * reads plus web and network-binary fetch results (electron/web.ts and electron/storage/attach.ts).
 *
 * It was split out of shared/ipc.ts by channel group. Shapes are unchanged and everything is
 * re-exported verbatim through the shared/ipc.ts facade, so callers keep their import paths.
 */

/* ---------- Attachments / web fetching ---------- */

/**
 * Result of reading an attachment (a file to send to the tutor agent).
 *
 * Unlike the local-file channel (markdown / text / html only), this one has **no extension whitelist**.
 * It classifies on the way back: images become a dataUrl, text becomes body text, everything else
 * only reports its size.
 *
 * Used by: preload's local.readAttach (readAttach in electron/storage/attach.ts),
 * src/learn/attachments.ts and src/components/agent/panel/useComposer.ts.
 */
export interface AttachReadResult {
  ok: boolean
  name?: string
  bytes?: number
  kind?: 'image' | 'text' | 'binary'
  text?: string
  dataUrl?: string
  truncated?: boolean
  error?: string
}

/** Web fetch result (the main process pulls the bytes: the renderer's fetch is bound by same-origin rules
 *  and cannot reach arbitrary sites).
 *  Used by: preload's web.fetch (channel web:fetch, electron/web.ts), src/learn/webDocs.ts and
 *  src/agent/sandbox/api.ts. */
export type WebFetchResult =
  | {
      ok: true
      url: string
      finalUrl: string
      status: number
      contentType: string
      kind: 'html' | 'text' | 'other'
      text: string
      bytes: number
      truncated: boolean
    }
  | { ok: false; error: string }

/**
 * Result of fetching a **network binary** (image / PDF) — channel web:fetchBinary,
 * fetchBinary in electron/web.ts.
 *
 * Why it is separate from web:fetch: that one only returns HTML / plain text (images and PDFs are
 * rejected as kind:'other'), while this one wants the raw bytes, carried over IPC as a data URL
 * (base64). The renderer then validates by purpose (magic bytes for images, the first four bytes for
 * PDFs). The channel itself imposes no content-type restriction.
 * Used by: preload's web.fetchBinary and src/learn/see.ts (the host side of api.see).
 */
export type WebBinaryFetchResult =
  | {
      ok: true
      url: string
      finalUrl: string
      status: number
      contentType: string
      /** Mime taken from response headers or magic bytes (informational only; the caller decides whether the content is acceptable) */
      mime: string
      bytes: number
      /** Bytes in `data:<mime>;base64,…` form */
      dataUrl: string
    }
  | { ok: false; error: string }

