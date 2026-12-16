/**
 * This file owns the IPC contract for the **native import/export** channel group: save-dialog
 * extension filters, binary save, and export-to-PDF request/result (see electron/app/exportPdf.ts).
 *
 * It was split out of shared/ipc.ts by channel group. Shapes are unchanged and everything is
 * re-exported verbatim through the shared/ipc.ts facade, so callers keep their import paths.
 */

/* ---------- Native import / export ---------- */

/** Extension filters for the save dialog: md / html for exported docs, JSON when none is given.
 *  Used by: payload.filters of preload's saveText, file:saveText in electron/app/ipc.ts,
 *  src/lib/exportDoc.ts and src/components/learn/workspace/useDocExport.ts. */
export interface SaveFilter {
  name: string
  extensions: string[]
}

export interface SaveBinaryPayload {
  suggestedName?: string
  data: Uint8Array | string
  title?: string
  filters?: SaveFilter[]
}

export type SaveBinaryResult =
  | { ok: true; path: string }
  | { ok: false; canceled?: boolean; error?: string }

/** Export-to-PDF request: the renderer supplies one styled HTML document; pagination happens in a
 *  hidden window in the main process.
 *  Used by: preload's exportPdf (channel file:exportPdf, layout in electron/app/exportPdf.ts),
 *  src/lib/exportDoc.ts and src/components/learn/workspace/useDocExport.ts. */
export interface ExportPdfPayload {
  suggestedName?: string
  html: string
  pageSize?: 'A4' | 'A3' | 'Letter'
  landscape?: boolean
  /** Stamp 'page n of m' in the footer */
  pageNumbers?: boolean
}

/** Export-to-PDF result: bytes exist only so the UI can say how large the file was; nothing branches on them.
 *  Used by: preload's exportPdf, electron/app/exportPdf.ts, and
 *  src/components/learn/workspace/useDocExport.ts. */
export type ExportPdfResult =
  | { ok: true; path: string; bytes: number }
  | { ok: false; canceled?: boolean; error?: string }

