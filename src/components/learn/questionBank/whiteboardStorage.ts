/** Per-goal, per-question whiteboard stroke persistence in renderer local storage. */
import { sanitizeWhiteboardStrokes, type WhiteboardStroke } from './whiteboardModel'

const KEY_PREFIX = 'unyra:question-whiteboard:v1'

export function whiteboardStorageKey(goalId: string, questionId: string): string {
  return `${KEY_PREFIX}:${goalId}:${questionId}`
}

export function loadWhiteboardStrokes(goalId: string, questionId: string): WhiteboardStroke[] {
  try {
    const raw = window.localStorage.getItem(whiteboardStorageKey(goalId, questionId))
    if (!raw) return []
    return sanitizeWhiteboardStrokes(JSON.parse(raw) as unknown)
  } catch {
    return []
  }
}

export function saveWhiteboardStrokes(
  goalId: string,
  questionId: string,
  strokes: readonly WhiteboardStroke[],
): void {
  try {
    const key = whiteboardStorageKey(goalId, questionId)
    if (strokes.length === 0) {
      window.localStorage.removeItem(key)
      return
    }
    window.localStorage.setItem(key, JSON.stringify(strokes))
  } catch {
    // Storage may be unavailable or full; drawing still works in memory.
  }
}
