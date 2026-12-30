/**
 * Composer wiring: connects useComposer (draft and attachments), usePlusMenu ('+' menu)
 * and Composer (how to draw), plus the local state for dragged-in files.
 *
 * Split into a hook because Composer.tsx should hold JSX only — this file owns 'who knows
 * whom': the menu ref, drag highlight, which attachment preview opens all align here.
 */

import { useState, type ReactNode } from 'react'
import type { AskAnswers, AskFormPayload } from '../../../agent/tools'
import type { PendingImage } from '../../../agent/types'
import type { QueuedMessage } from '../../../learn/agentQueue'
import { Composer } from './Composer'
import type { ComposerApi } from './useComposer'
import { usePlusMenu, type PlusMenuApi } from './usePlusMenu'
import type { SessionMenu } from './sessionMenuTypes'
import { docChipReceive } from '../../../lib/docChip'
import { CHIP_MIME, parseChipJson } from '../../../lib/chipSyntax'

export interface ComposerUiProps {
  composer: ComposerApi
  running: boolean
  /** Lock the input area (non-communicative voice work session): pass through to Composer as-is */
  locked?: boolean
  hasKey: boolean
  /** Current provider's display name, used only for the 'not configured' hint */
  providerLabel: string
  /** Wait queue (messages sent while the agent is running): pass through to Composer to draw above the composer */
  queue: QueuedMessage[]
  onQueueDrop: (id: string) => void
  onQueueSendNow: (id: string) => void
  /**
   * Structured form waiting to answer (started by api.ask): shown above the composer, the
   * sandbox stays blocked until submission. The id identifies this form instance (key
   * changes on reopening a form, old answers do not mix).
   */
  ask: { id: string; form: AskFormPayload } | null
  onAskSubmit: (answers: AskAnswers) => void
  onAskCancel: () => void
  onModelChanged: () => void
  onStop: () => void
  /** Open the thumbnail in the composer to see the large image */
  onOpenPreview: (image: PendingImage) => void
  /** 'More → Compact': compress the current conversation into a task-state snapshot */
  onCompact: () => void
  /** 'More → Conversations': private chat session switcher submenu */
  sessionMenu?: SessionMenu
  /** Compaction entry grayed out when agent / work is busy */
  compactDisabled?: boolean
  /** Compacting in progress */
  compacting?: boolean
  /** Work mode (see the Composer.workMode note): the panel is viewing a work session */
  workMode?: { name: string; running: boolean }
  /** Work session entry (button + popup list), inserted to the left of the model selector */
  workSlot?: ReactNode
  /** Current Agent's role / work strategy entry: inserted to the right of the model selector, same row as voice */
  strategySlot?: ReactNode
  /** Whether this panel is the current tab (passed through to Composer as-is: hidden panels do not register the chip landing) */
  active?: boolean
  /** Message list locator button entry: inserted to the right of the '+' menu */
  msgNavSlot?: ReactNode
}

export function ComposerUi(props: ComposerUiProps): ReactNode {
  const { composer } = props
  /** Drag hover: highlight the composer to tell the user 'drop it here' */
  const [dragOver, setDragOver] = useState(false)

  const menu: PlusMenuApi = usePlusMenu({
    menuOpen: composer.menuOpen,
    menuMounted: composer.menuMounted,
    menuClosing: composer.menuClosing,
    setMenuOpen: composer.setMenuOpen,
    buttonMount: composer.onMenuButtonMount,
    panelMount: composer.onMenuPanelMount,
  })

  const dropInto = (e: React.DragEvent) => {
    // References dragged in from a file manager / externally (HTML5 drag-and-drop path): take priority over files — they are part of the conversation
    const chipRaw = e.dataTransfer.getData(CHIP_MIME)
    if (chipRaw) {
      e.preventDefault()
      setDragOver(false)
      const p = parseChipJson(chipRaw)
      if (p) docChipReceive(p)
      return
    }
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    setDragOver(false)
    void composer.addDropped([...e.dataTransfer.files])
  }

  return (
    <Composer
      {...props}
      menuMounted={menu.menuMounted}
      menuClosing={menu.menuClosing}
      menuOpen={menu.menuOpen}
      panelMount={menu.panelMount}
      buttonMount={menu.buttonMount}
      toggle={menu.toggle}
      plusButtonClass={menu.plusButtonClass}
      // Attachment entry is provided by the composer (see useComposer)
      onAttach={() => void composer.pickAttachment()}
      dragOver={dragOver}
      onDragOver={(e) => {
        // Files and references light up: dragging plain text in should do nothing.
        // dropEffect explicitly set to copy: the drag source declares effectAllowed=copy; the two sides must agree.
        if (!e.dataTransfer.types.includes('Files') && !e.dataTransfer.types.includes(CHIP_MIME)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={dropInto}
    />
  )
}
