/**
 * calculatorState: global floating calculator state manager.
 *
 * Tracks the calculator's expanded/collapsed state and current mode (standard, scientific,
 * programmer); it can be dispatched by the Vim colon command (:calc), the top toolbar menu
 * (ToolsButton), and global shortcuts.
 */

export type CalculatorMode = 'standard' | 'scientific' | 'programmer'

export interface CalculatorState {
  isOpen: boolean
  mode: CalculatorMode
}

let currentState: CalculatorState = {
  isOpen: false,
  mode: 'standard',
}

const listeners = new Set<() => void>()

function notify(): void {
  listeners.forEach((listener) => {
    try {
      listener()
    } catch {
      // Defensive guard against crashes
    }
  })
}

export function getCalculatorState(): CalculatorState {
  return currentState
}

export function subscribeCalculator(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Open the calculator, optionally specifying a mode (omitted = reuse the last mode) */
export function openCalculator(mode?: CalculatorMode): void {
  currentState = {
    isOpen: true,
    mode: mode ?? currentState.mode,
  }
  notify()
}

/** Close the calculator */
export function closeCalculator(): void {
  if (!currentState.isOpen) return
  currentState = {
    ...currentState,
    isOpen: false,
  }
  notify()
}

/** Toggle the calculator's expanded/collapsed state (if open and a different mode is given, switch mode) */
export function toggleCalculator(mode?: CalculatorMode): boolean {
  if (currentState.isOpen) {
    if (mode && mode !== currentState.mode) {
      currentState = {
        ...currentState,
        mode,
      }
      notify()
      return true
    }
    closeCalculator()
    return false
  } else {
    openCalculator(mode)
    return true
  }
}

/** Switch the calculator mode */
export function setCalculatorMode(mode: CalculatorMode): void {
  if (currentState.mode === mode) return
  currentState = {
    ...currentState,
    mode,
  }
  notify()
}
