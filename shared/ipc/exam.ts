/**
 * This file owns the IPC contract for the **exam window** channel group: open/close receipts for the
 * exam window, the close reason, and handwritten-answer crop/rotate results
 * (see electron/app/examWindow.ts).
 *
 * It was split out of shared/ipc.ts by channel group. Shapes are unchanged and everything is
 * re-exported verbatim through the shared/ipc.ts facade, so callers keep their import paths.
 */

/* ---------- Exam window ---------- */

/** Result of opening the exam window. `reused` means **no new window** was created — the one already
 *  open was brought to the front: only one exam window may exist per process
 *  (see exam:open in electron/app/examWindow.ts).
 *  Used by: preload's examHost.open, electron/app/examWindow.ts, and src/learn/useExamBridge.ts. */
export interface ExamOpenResult {
  ok: boolean
  reused?: boolean
  error?: string
}

/** Why the exam window closed: host = the main window asked it to close; quit = the app is exiting or
 *  the main window is gone; closed = the exam UI closed itself.
 *  Used by: exam:windowClosed in electron/app/examWindow.ts, preload's examHost.onClosed, and
 *  src/learn/useExamBridge.ts. */
export type ExamCloseReason = 'host' | 'quit' | 'closed'

export type CropBoxInput =
  | [number, number, number, number]
  | { x: number; y: number; width: number; height: number }
  | { ymin: number; xmin: number; ymax: number; xmax: number }

export interface CropImageResult {
  ok: boolean
  croppedPath?: string
  dataUrl?: string
  error?: string
}

export interface PreviewCropResult {
  ok: boolean
  previewPath?: string
  dataUrl?: string
  rect?: { x: number; y: number; width: number; height: number }
  box?: [number, number, number, number]
  error?: string
}

export interface RotateImageResult {
  ok: boolean
  rotatedPath?: string
  dataUrl?: string
  error?: string
}

