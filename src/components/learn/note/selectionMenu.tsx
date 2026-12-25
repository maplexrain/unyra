/**
 * What this file holds: the menu that pops up after selecting text — which items it has, how
 * number keys are labeled, and how it is laid out in the viewport (position is measured by
 * surface/useSurfaceSelection and written into style).
 *
 * Since 2026-12 the menu has **only "mark"**: understand / note merged into "gloss", attached
 * to the marker's tip card (note/GlossPanel), and no longer
 * take a slot in the selection menu.
 *
 * The action itself is **not here**: the menu only reports "which item was clicked"
 * (runAction).
 */
import { type ReactNode, type RefObject } from 'react'
import type { SurfaceSelection } from '../../../lib/contentSurface'
import { t } from '../../../i18n'
import { builtinSelectionItems, type SelectionArrow } from '../../../../shared/selectionMenuDefs'
import { SelectionIcon, SelectionMenuCard, type SelectionMenuItem } from '../selection/SelectionMenuCard'
import { HighlightColorMenu } from '../selection/HighlightColorPicker'
import type { HighlightColorKey } from '../../../../shared/annotationHighlights'

/** The selection menu's data for the doc page is the selection produced by the content-rendering display layer */
export type SelectionMenu = SurfaceSelection

/** One selected-text menu item. Array order = display order = number keys 1..n */
export interface MenuAction {
  key: 'understand' | 'note' | 'mark'
  hotkey?: number
  label: string
  icon: ReactNode
  title: string
  disabled?: boolean
}

interface Props {
  /** The selection this menu corresponds to; not rendered when null (kept so the exit-animation frame doesn't read null and crash) */
  menu: SelectionMenu | null
  /** Menu container: positioning measures its size, number keys find buttons by [data-hotkey] */
  menuRef: RefObject<HTMLDivElement | null>
  /** Whether the exit animation is playing (managed by the upper usePresence) */
  menuClosing: boolean
  /** Click an item: the action lives in the upper layer; mark accepts an optional shortcut color */
  runAction: (key: MenuAction['key'], opts?: { highlight?: HighlightColorKey }) => void
  /** Close the menu */
  onClose: () => void
  /** Extra host-contributed items after the built-ins (e.g. plugin selection actions on web tabs) */
  extraItems?: SelectionMenuItem[]
  /** Arrow nub pointing at the selected text (computed by the positioning layer) */
  arrow?: SelectionArrow | null
}

/** The native title holds a summary only: stuffing the whole 1000-char segment into title would become a long, hard-to-read bar */
function titlePreview(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 40 ? `${flat.slice(0, 40)}…` : flat
}

/** The selection menu itself: a fixed-position overlay, positioned by the upper layer into style */
export function SelectionMenuPopup({ menu, menuRef, menuClosing, runAction, onClose, extraItems, arrow }: Props) {
  /* ---------- Menu items: shared by rendering and number keys ---------- */

  // No selection means no menu (menu still exists on the exit-animation frame, so it renders as usual)
  if (!menu) return null

  const m = menu

  const items: SelectionMenuItem[] = builtinSelectionItems().map((def) => ({
    key: def.key,
    label: m.hasMark && def.key === 'mark' ? t(def.labelMarked ?? def.label) : t(def.label),
    title:
      def.key === 'understand'
        ? t('Mark "{0}" and have AI write a definition', titlePreview(m.text))
        : def.key === 'note'
          ? t('Mark "{0}" and open definition manager', titlePreview(m.text))
          : m.hasMark
            ? t('Remove existing marks in selection')
            : t('Mark "{0}"; hover later to add a definition', titlePreview(m.text)),
    icon: <SelectionIcon paths={def.paths} />,
    hotkey: def.hotkey,
    ...(def.key === 'mark'
      ? {
          submenu: (
            <HighlightColorMenu
              onPick={(color) => {
                runAction('mark', { highlight: color })
                onClose()
              }}
            />
          ),
        }
      : {}),
    onClick: () => runAction(def.key),
  }))
  if (extraItems && extraItems.length) items.push(...extraItems)

  return (
    <div
      ref={menuRef}
      // Position is written into style after surface/useSurfaceSelection measures the doc
      // column and the menu's own size; the initial value is moved off-viewport first to avoid
      // jumping in from the top-left corner on the entering frame.
      style={{ left: -9999, top: -9999 }}
      className="fixed z-30"
    >
      {/*
        Animation sits on the inner layer: the outer layer is positioned with inline left /
        top; the animation's fill-mode would freeze transform to none, and applying it to the
        outer layer would eat the entering offset.
      */}
      <SelectionMenuCard
        text={menu.text}
        onClose={onClose}
        arrow={arrow}
        className={`max-w-[calc(100vw-24px)] ${menuClosing ? 'moji-out' : 'moji-in-soft'}`}
        items={items}
      />
    </div>
  )
}