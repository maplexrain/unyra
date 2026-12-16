/**
 * This file owns the IPC contract for the **screenshot and screen recording** channel group:
 * capture/recording results plus image save/copy (see the screenshot tooling on the Electron side).
 *
 * It was split out of shared/ipc.ts by channel group. Shapes are unchanged and everything is
 * re-exported verbatim through the shared/ipc.ts facade, so callers keep their import paths.
 */

/* ---------- Screenshot and screen recording tools ---------- */

export type ScreenCaptureResult =
  | { ok: true; dataUrl: string }
  | { ok: false; error: string }

export type ScreenRecordResult =
  | { ok: true; status?: string }
  | { ok: false; error: string }

export interface ImageSavePayload {
  suggestedName?: string
  dataUrl: string
}

export type ImageSaveResult =
  | { ok: true; path?: string; canceled?: boolean }
  | { ok: false; error: string }

export type ImageCopyResult =
  | { ok: true }
  | { ok: false; error: string }

