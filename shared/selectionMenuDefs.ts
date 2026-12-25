/**
 * Single source of truth for the selection menu: item order / hotkeys / icon shapes / geometry
 * / colors.
 *
 * All three renderers take from here; each keeps only "how to lay out" and "what the click
 * does":
 * - Doc page, PDF page (React): src/components/learn/selection/SelectionMenuCard.tsx
 * - Browser page (script injected into the guest page): shared/webSelectionMenu.ts
 *
 * Why the renderers aren't merged into one: the web-tab menu runs inside **someone else's
 * page**, where build-time React and the icon library are unavailable, and external resources
 * should not be injected into the page (offline / CSP would break it); only string-built DOM
 * is possible. So the unification lives at the "definition" layer, rather than forcing one
 * component.
 *
 * 2026-12: all three became "mark + follow-up action"; there are no longer standalone
 * understand / note data:
 * - Understand: mark + AI gloss (open the hover-card first-level page and generate an AI gloss)
 * - Note: mark + open the hover-card second-level page (manage glosses)
 * - Mark: mark only; add a gloss yourself on hover afterward.
 */

export type SelectionItemKey = 'understand' | 'note' | 'mark'

export interface SelectionItemDef {
  key: SelectionItemKey
  /** Action name the browser page reports back to the main process */
  action: 'selection:learn' | 'selection:note' | 'selection:mark'
  /** Display order = number keys, starting at 1 */
  hotkey: number
  /** i18n key (t() applied before rendering) */
  label: string
  /** Label used when a marker already exists in the selection */
  labelMarked?: string
  /** Path snippet inside the 18×18 viewBox: shared same shape by React and the injected script */
  paths: string
}

/** Common attrs for inline icons: both sides render by this string so shapes match */
export const SELECTION_ICON_ATTRS =
  'width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"'

export const SELECTION_ITEMS: readonly SelectionItemDef[] = [
  {
    key: 'understand',
    action: 'selection:learn',
    hotkey: 1,
    label: 'Explain',
    paths:
      '<path d="M9 13.2a3.3 3.3 0 1 0-1.9-6.1 3.3 3.3 0 0 0 1.9 6.1Z"/><path d="M7.7 15.2h2.6"/><path d="M9 1.6v1.4M3.4 3.4l1 1M14.6 3.4l-1 1M2 9h1.3M14.7 9H16"/>',
  },
  {
    key: 'note',
    action: 'selection:note',
    hotkey: 2,
    label: 'Annotate',
    paths:
      '<path d="M12.3 2.9l2.2 2.2L6 13.6l-3 .8.8-3z"/><path d="M10.9 4.3l2.2 2.2"/>',
  },
  {
    key: 'mark',
    action: 'selection:mark',
    hotkey: 3,
    label: 'Highlight',
    labelMarked: 'Remove highlight',
    paths: '<path d="M4.2 11.6l2-4.4 4.6-4.6 3 3-4.6 4.6z"/><path d="M3 15.4h7.4"/>',
  },
]

/** Menu geometry (px): the injected script can only use literals, and the React side also takes it from here, so the two don't differ by a few pixels */
export const SELECTION_METRICS = {
  /** Card minimum width; the actual width follows the action row (never the selected text preview) */
  minWidth: 300,
  /** Card radius */
  radius: 8,
  /** Card padding */
  pad: 4,
  /** Action-row button height */
  itemHeight: 32,
  /** Action-row font size */
  itemFont: 11.5,
  /** Top selected-text preview font size */
  previewFont: 10.5,
  /** Input box / result body font size */
  bodyFont: 12,
  /** Input area padding (corresponds to px-2 py-1.5 in the card) */
  editorPaddingY: 6,
  editorPaddingX: 8,
  /** Height and font size of the "back / save" buttons in the input area */
  editorActionHeight: 28,
  /** Gap between menu and selection */
  gapToSelection: 8,
  /** Minimum gap to the viewport edge */
  viewportMargin: 8,
  /** Arrow tip attached to the card edge, pointing at the selected text */
  arrowWidth: 14,
  arrowHeight: 7,
  /** Minimum distance of the arrow center from the card's left / right edge */
  arrowInset: 16,
} as const

export type SelectionArrowSide = 'top' | 'bottom'

export interface SelectionArrow {
  /** Which edge of the card the arrow sits on (top = card below selection, bottom = card above selection) */
  side: SelectionArrowSide
  /** Arrow center x, in px from the card's outer left edge */
  x: number
}

/**
 * Place the arrow so it points at `targetX` (viewport x of the selection anchor) while staying
 * inside the card's straight edge; clamped to `arrowInset` so it never spills past the rounded corner.
 */
export function selectionArrowFor(
  side: SelectionArrowSide,
  targetX: number,
  menuLeft: number,
  menuWidth: number,
): SelectionArrow {
  const min = SELECTION_METRICS.arrowInset
  const max = Math.max(min, menuWidth - SELECTION_METRICS.arrowInset)
  return { side, x: Math.min(Math.max(min, targetX - menuLeft), max) }
}

/** Theme palette: the injected script takes color values; the React side still uses Tailwind tokens; values here are authoritative */
export const SELECTION_PALETTE = {
  light: {
    border: 'rgba(31,27,23,0.16)',
    background: '#fffdf9',
    shadow: 'rgba(31,27,23,0.24)',
    divider: 'rgba(31,27,23,0.10)',
    preview: 'rgba(31,27,23,0.52)',
    close: 'rgba(31,27,23,0.40)',
  },
  dark: {
    border: 'rgba(255,255,255,0.16)',
    background: '#26221e',
    shadow: 'rgba(0,0,0,0.36)',
    divider: 'rgba(255,255,255,0.10)',
    preview: 'rgba(243,239,232,0.58)',
    close: 'rgba(243,239,232,0.45)',
  },
} as const

/**
 * Built-in items. The `understand` field in the signature is kept only for compatibility
 * with old callers (the menu item no longer relates to it); passing anything has no effect.
 */
export function builtinSelectionItems(_opts?: { understand?: boolean }): SelectionItemDef[] {
  return SELECTION_ITEMS.map((it) => ({ ...it }))
}