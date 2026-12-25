/**
 * Vim colon-command executor (for the global command line and shortcut dispatch):
 * runs global Ex commands such as :w, :q, :wq, :edit, :browser, :fullscreen, :open.
 */

import { triggerShortcutAction } from './shortcuts'
import { openVimPage } from './vimPage'
import { toggleEditorPreview, swapEditorPreview } from '../components/learn/editor/previewBus'
import { toggleAgentPanel, sendAgentMessage } from './agentFocus'
import { toggleExplorer } from './explorerFocus'
import { getVimEditorBridge, getGlobalTabOperations, scrollCursorToCenter } from './vimCommands'
import { executeOpenTarget } from './vimOpenTargets'
import { normalizeWebInput } from '../learn/webUrl'
import { toggleCalculator, openCalculator, type CalculatorMode } from './calculatorState'
import { t } from '../i18n'

/**
 * Execute a Vim colon command uniformly (called by the global command bar or shortcuts)
 */
export function executeVimCommand(rawCmd: string): { success: boolean; message?: string } {
  const line = rawCmd.trim()
  if (!line) return { success: false }

  // Strip the leading colon ':'
  const clean = line.startsWith(':') ? line.slice(1).trim() : line
  if (!clean) return { success: false }

  const parts = clean.split(/\s+/)
  const cmd = parts[0]
  const isForce = cmd.endsWith('!')
  const baseCmd = isForce ? cmd.slice(0, -1) : cmd

  const activeBridge = getVimEditorBridge()
  const globalTabOps = getGlobalTabOperations()

  switch (baseCmd) {
    case 'w':
    case 'write': {
      if (activeBridge?.onSave) {
        void activeBridge.onSave(isForce)
        return { success: true, message: t('[Saved]') }
      }
      const ok = triggerShortcutAction('learn.save')
      return { success: ok, message: ok ? t('[Saved]') : t('[Save failed]') }
    }
    case 'sync': {
      if (activeBridge?.onSync) {
        void Promise.resolve(activeBridge.onSync(isForce))
        return { success: true, message: isForce ? t('[Syncing (forced)…]') : t('[Syncing…]') }
      }
      return { success: false, message: t('[Sync is not supported for the current file]') }
    }
    case 'q':
    case 'quit': {
      if (globalTabOps?.closeTab) {
        globalTabOps.closeTab(isForce)
        return { success: true }
      }
      if (activeBridge?.onClose) {
        activeBridge.onClose(isForce)
        return { success: true }
      }
      const ok = triggerShortcutAction('learn.closeTab')
      return { success: ok }
    }
    case 'wq':
    case 'x':
    case 'xit': {
      if (activeBridge?.onSave) {
        void activeBridge.onSave(isForce)
      } else {
        triggerShortcutAction('learn.save')
      }
      if (activeBridge?.onClose) {
        activeBridge.onClose(isForce)
      } else if (globalTabOps?.closeTab) {
        globalTabOps.closeTab(isForce)
      } else {
        triggerShortcutAction('learn.closeTab')
      }
      return { success: true }
    }
    case 'tabnew':
    case 'tabedit':
    case 'tabe':
    case 'new': {
      if (activeBridge?.onNewTab) {
        activeBridge.onNewTab()
        return { success: true, message: t('[New blank file]') }
      }
      if (globalTabOps?.newTab) {
        globalTabOps.newTab()
        return { success: true, message: t('[New blank file]') }
      }
      return { success: false, message: t('[New tabs are not supported in the current environment]') }
    }
    case 'term':
    case 'terminal': {
      const arg = parts.slice(1).join(' ').toLowerCase().trim()
      let shell: 'powershell' | 'cmd' | 'bash' | undefined = undefined
      if (arg.startsWith('cmd')) shell = 'cmd'
      else if (arg.startsWith('bash') || arg.startsWith('git') || arg.startsWith('sh')) shell = 'bash'
      else if (arg.startsWith('pwsh') || arg.startsWith('power')) shell = 'powershell'

      if (globalTabOps?.openTerminalTab) {
        globalTabOps.openTerminalTab(shell)
        return { success: true, message: t('[Terminal opened{0}]', shell ? ` (${shell})` : '') }
      }
      if (globalTabOps?.openTab) {
        globalTabOps.openTab({ kind: 'terminal' })
        return { success: true, message: t('[Terminal opened]') }
      }
      return { success: false, message: t('[Opening a terminal is not supported in the current environment]') }
    }
    case 'focus':
    case 'termfocus':
    case 'tf': {
      if (typeof document === 'undefined') {
        return { success: false, message: t('[No active terminal in the current environment]') }
      }
      const termInput = document.querySelector<HTMLTextAreaElement>('[data-terminal-input]')
      if (termInput) {
        termInput.focus()
        return { success: true, message: t('[Terminal focused]') }
      }
      return { success: false, message: t('[No active terminal in the current tab]') }
    }
    case 'calc':
    case 'calculator': {
      const arg = parts.slice(1).join(' ').toLowerCase().trim()
      let mode: CalculatorMode | undefined = undefined
      if (arg.startsWith('sci')) mode = 'scientific'
      else if (arg.startsWith('prog') || arg.startsWith('bin') || arg.startsWith('hex')) mode = 'programmer'
      else if (arg.startsWith('stan') || arg.startsWith('std')) mode = 'standard'

      if (mode) {
        openCalculator(mode)
        return { success: true, message: t('[Calculator opened ({0})]', mode) }
      }
      const isNowOpen = toggleCalculator()
      return { success: true, message: isNowOpen ? t('[Calculator opened]') : t('[Calculator closed]') }
    }
    case 'tabc':
    case 'tabclose':
    case 'bd':
    case 'bdelete': {
      if (globalTabOps?.closeTab) {
        globalTabOps.closeTab(isForce)
        return { success: true }
      }
      if (activeBridge?.onClose) {
        activeBridge.onClose(isForce)
        return { success: true }
      }
      const ok = triggerShortcutAction('learn.closeTab')
      return { success: ok }
    }
    case 'tabo':
    case 'tabonly': {
      const opts = isForce ? undefined : { skipDirty: true }
      if (globalTabOps?.closeOtherTabs) {
        globalTabOps.closeOtherTabs(isForce, opts)
        return { success: true, message: t('[Other tabs closed]') }
      }
      if (activeBridge?.onCloseOthers) {
        activeBridge.onCloseOthers(isForce, opts)
        return { success: true, message: t('[Other tabs closed]') }
      }
      return { success: false }
    }
    case 'tabn':
    case 'tabnext':
    case 'bn':
    case 'bnext': {
      if (globalTabOps?.nextTab) {
        globalTabOps.nextTab()
        return { success: true }
      }
      if (activeBridge?.onNextTab) {
        activeBridge.onNextTab()
        return { success: true }
      }
      return { success: false }
    }
    case 'tabp':
    case 'tabprevious':
    case 'bp':
    case 'bprev': {
      if (globalTabOps?.prevTab) {
        globalTabOps.prevTab()
        return { success: true }
      }
      if (activeBridge?.onPrevTab) {
        activeBridge.onPrevTab()
        return { success: true }
      }
      return { success: false }
    }
    case 'sp':
    case 'split': {
      if (activeBridge?.onSplit) {
        activeBridge.onSplit('horizontal')
        return { success: true, message: t('[Horizontal split]') }
      }
      return { success: false }
    }
    case 'vs':
    case 'vsplit': {
      if (activeBridge?.onSplit) {
        activeBridge.onSplit('vertical')
        return { success: true, message: t('[Vertical split]') }
      }
      return { success: false }
    }
    case 'only':
    case 'on': {
      toggleEditorPreview(false)
      return { success: true, message: t('[Editor pane only]') }
    }
    case 'preview':
    case 'prev': {
      const arg = clean.slice(baseCmd.length).trim().toLowerCase()
      if (arg === 'switch') {
        swapEditorPreview()
        return { success: true, message: t('[Editor and preview swapped]') }
      }
      toggleEditorPreview()
      return { success: true, message: t('[Split preview toggled]') }
    }
    case 'resources':
    case 'res': {
      const expanded = toggleExplorer()
      if (expanded === null) return { success: false, message: t('[No explorer available]') }
      return { success: true, message: expanded ? t('[Explorer expanded]') : t('[Explorer collapsed]') }
    }
    case 'focus':
    case 'fo': {
      const view = activeBridge?.getView?.()
      if (!view) return { success: false, message: t('[No editor available]') }
      view.focus()
      return { success: true, message: t('[Focus returned to the editor]') }
    }
    case 'agent':
    case 'ag': {
      const msg = clean.slice(cmd.length).trim()
      if (msg) {
        sendAgentMessage(msg)
        return { success: true, message: t('[Message sent to tutor: {0}]', msg.slice(0, 16)) }
      }
      toggleAgentPanel()
      return { success: true }
    }
    case 'center':
    case 'zz': {
      const view = activeBridge?.getView?.()
      if (view && scrollCursorToCenter(view)) {
        return { success: true, message: t('[Cursor line centered]') }
      }
      return { success: false, message: t('[No active editor]') }
    }
    case 'vim':
    case 'cheat': {
      openVimPage()
      return { success: true, message: t('[Opening Vim command reference]') }
    }
    case 'find': {
      triggerShortcutAction('doc.find')
      return { success: true }
    }
    case 'replace': {
      triggerShortcutAction('doc.replace')
      return { success: true }
    }
    case 'edit':
    case 'e': {
      if (globalTabOps?.switchToEdit) {
        return globalTabOps.switchToEdit()
      }
      return { success: false, message: t('[Switching to edit is not supported in the current environment]') }
    }
    case 'view':
    case 'read':
    case 'browse':
    case 'noedit': {
      if (globalTabOps?.switchToView) {
        return globalTabOps.switchToView()
      }
      return { success: false, message: t('[Switching to view mode is not supported in the current environment]') }
    }
    case 'wrap': {
      if (activeBridge?.onSetWrap) {
        activeBridge.onSetWrap(true)
        return { success: true, message: t('[Word wrap enabled]') }
      }
      return { success: false, message: t('[Word wrap setting is not supported in the current environment]') }
    }
    case 'nowrap': {
      if (activeBridge?.onSetWrap) {
        activeBridge.onSetWrap(false)
        return { success: true, message: t('[Word wrap disabled]') }
      }
      return { success: false, message: t('[Word wrap setting is not supported in the current environment]') }
    }
    case 'set': {
      const opt = clean.slice(baseCmd.length).trim().toLowerCase()
      if (opt === 'wrap') {
        if (activeBridge?.onSetWrap) {
          activeBridge.onSetWrap(true)
          return { success: true, message: t('[Word wrap enabled]') }
        }
        return { success: false, message: t('[Word wrap setting is not supported in the current environment]') }
      }
      if (opt === 'nowrap') {
        if (activeBridge?.onSetWrap) {
          activeBridge.onSetWrap(false)
          return { success: true, message: t('[Word wrap disabled]') }
        }
        return { success: false, message: t('[Word wrap setting is not supported in the current environment]') }
      }
      return { success: true, message: t('[Set option: {0}]', opt) }
    }
    case 'browser':
    case 'web': {
      const rawUrl = clean.slice(baseCmd.length).trim()
      const url = rawUrl ? normalizeWebInput(rawUrl) : ''
      if (globalTabOps?.openWebTab) {
        globalTabOps.openWebTab(url)
        return { success: true, message: url ? t('[Opened web page: {0}]', url.slice(0, 24)) : t('[Browser tab opened]') }
      }
      return { success: false, message: t('[Opening a browser is not supported in the current environment]') }
    }
    case 'open':
    case 'o': {
      const arg = clean.slice(baseCmd.length).trim()
      return executeOpenTarget(arg)
    }
    case 'mark': {
      if (globalTabOps?.markSelection) {
        return globalTabOps.markSelection()
      }
      return { success: false, message: t('[Marking is not supported in the current environment]') }
    }
    case 'comment':
    case 'note': {
      if (globalTabOps?.commentSelection) {
        return globalTabOps.commentSelection()
      }
      return { success: false, message: t('[Annotation is not supported in the current environment]') }
    }
    case 'know':
    case 'understand': {
      if (globalTabOps?.knowSelection) {
        return globalTabOps.knowSelection()
      }
      return { success: false, message: t('[Understanding is not supported in the current environment]') }
    }
    case 'study':
    case 'learn': {
      if (globalTabOps?.studySelection) {
        return globalTabOps.studySelection()
      }
      return { success: false, message: t('[Deep learning is not supported in the current environment]') }
    }
    case 'ask': {
      const q = clean.slice(baseCmd.length).trim()
      if (globalTabOps?.askSelection) {
        return globalTabOps.askSelection(q)
      }
      return { success: false, message: t('[Asking is not supported in the current environment]') }
    }
    case 'help':
    case 'h': {
      return {
        success: true,
        message: t(':w Save | :q Close | :edit Edit | :browser Browser | :open Open target | :sp/:vs Split'),
      }
    }
    default:
      return { success: false, message: t('Unknown command: :{0}', baseCmd) }
  }
}
