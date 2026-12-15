/**
 * Display rules for the status panel on the right of the mind page.
 *
 * Page width is computed from the whole agent page width measured by AgentSlot: only at
 * 1400 wide does it split into two columns; otherwise the right panel would squeeze the
 * message column narrower than before, so it hides and lets the list take the whole space.
 */
export const MIND_INSPECTOR_MIN_WIDTH = 1400

export function mindInspectorVisible(mode: 'chat' | 'mind', pageWidth: number): boolean {
  return mode === 'mind' && pageWidth >= MIND_INSPECTOR_MIN_WIDTH
}
