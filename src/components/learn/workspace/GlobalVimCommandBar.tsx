import { useState, useEffect, useRef, useMemo } from 'react'
import { executeVimCommand } from '../../../lib/vimCommands'
import { setGlobalCommandBarOpener } from '../../../lib/commandBarFocus'
import { matchVimCommands, type VimCommandInfo } from '../../../lib/vimCommandCatalog'
import { getOpenTargets, type VimOpenTarget } from '../../../lib/vimOpenTargets'
import { browseVimSearch, dispatchBrowseSearch } from '../../../lib/browseVimSearch'
import VimOpenDropdown from './VimOpenDropdown'
import VimTerminalDropdown, { filterTerminalOptions } from './VimTerminalDropdown'
import VimCalcDropdown, { filterCalcOptions } from './VimCalcDropdown'
import { preserveCurrentSelection, restoreOrClearPreservedSelection } from './vimSelectionPreserve'
import { initDoubleShiftListener } from '../../../lib/doubleShiftListener'
import { t } from '../../../i18n'

/**
 * Global Vim colon-command input bar — the **single command input box**, same
 * component on edit pages and non-edit pages:
 *
 * 1. On non-edit pages invoke with Shift+: the editor's `:` is also taken over
 *    here (see lib/commandBarFocus's bridge; the '/' search prompt still goes
 *    through CodeMirror's native panel);
 * 2. Prefix suggestion: candidates (command + one-line description) listed below,
 *    navigate with arrow keys, the input box previews the completed form in
 *    **ghost text**, Tab completes once;
 * 3. Enter executes (in prompt mode, hands the text back to the editor's vim
 *    command line); Esc / empty input backspace / clicking the mask / focus
 *    slipping out all close it — in prompt mode closing always **cancels**,
 *    returning the vim command-line state (otherwise the editor sticks at
 *    'command line open', all keypresses fall through — exactly the 'forgot to
 *    switch input box' conflict);
 * 4. Positioned as a centered faint-glow card 10vh from the top (moved up another
 *    step from 14vh on 2026-12-05: the candidate list pushes the card down, and
 *    at 14vh the last rows easily pressed against the window bottom edge),
 *    visually unified with the editor.
 */
export default function GlobalVimCommandBar() {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<':' | '/' | '?'>(':')
  const [value, setValue] = useState('')
  /**
   * The **hand-back channel** for the editor's Vim command line: present = this
   * input was invoked by `:` or `/`, `?` in the editor (prompt mode). On Enter,
   * hand the final text back to vim to execute (processCommand → registered Ex
   * command or search); the command bar does not execute it twice. On cancel, hand
   * back undefined (the bridge side uses vim's own Esc branch to clear state).
   */
  const finishRef = useRef<((input?: string) => void) | null>(null)
  /** Live input sync channel: in search mode, notify Vim/browse-mode highlight and location in real time as you type */
  const queryChangeRef = useRef<((input: string) => void) | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  /** Closing-in-progress marker: prevent handleInputBlur from firing a no-arg close(false) that clears search state during submit or close */
  const closingRef = useRef(false)
  /** Mirror of open (used in the window keyboard listener): while open, do not respond to Shift+: again, and do not wash away the attached vim prompt */
  const openRef = useRef(false)
  useEffect(() => {
    openRef.current = open
    if (open) {
      closingRef.current = false
    }
  }, [open])

  // Global double-Shift detection to invoke :open mode
  useEffect(() => {
    return initDoubleShiftListener()
  }, [])

  /* ---------- Search mode (/ and ?), :open target, :terminal type and :calc type detection ---------- */
  const isSearchMode = mode === '/' || mode === '?'
  const openMatch = !isSearchMode && value.match(/^:?\s*(?:open\b\s*(.*)|o\s+(.*))$/i)
  const isOpenMode = !isSearchMode && Boolean(openMatch)
  const openQuery = openMatch ? (openMatch[1] ?? openMatch[2] ?? '') : ''
  const openTargets = useMemo(() => {
    if (!isOpenMode) return []
    return getOpenTargets(openQuery)
  }, [isOpenMode, openQuery])

  const termMatch = !isSearchMode && value.match(/^:?\s*(?:terminal\b\s*(.*)|term\b\s+(.*))$/i)
  const isTerminalMode = !isSearchMode && Boolean(termMatch)
  const termArg = termMatch ? (termMatch[1] ?? termMatch[2] ?? '') : ''
  const termOptions = useMemo(() => {
    if (!isTerminalMode) return []
    return filterTerminalOptions(termArg)
  }, [isTerminalMode, termArg])

  const calcMatch = !isSearchMode && value.match(/^:?\s*(?:calc\b\s+(.*)|calculator\b\s+(.*))$/i)
  const isCalcMode = !isSearchMode && Boolean(calcMatch)
  const calcArg = calcMatch ? (calcMatch[1] ?? calcMatch[2] ?? '') : ''
  const calcOptions = useMemo(() => {
    if (!isCalcMode) return []
    return filterCalcOptions(calcArg)
  }, [isCalcMode, calcArg])

  /* ---------- Prefix suggestion: candidates and ghost completion ---------- */
  const matches = useMemo(
    () => (isOpenMode || isTerminalMode || isCalcMode || isSearchMode ? [] : matchVimCommands(value)),
    [isOpenMode, isTerminalMode, isCalcMode, isSearchMode, value]
  )
  const [selected, setSelected] = useState(-1)
  /** Ghost preview target: the one selected with arrow keys; if none selected, take the first candidate */
  const ghostIdx = selected >= 0 && selected < matches.length ? selected : matches.length ? 0 : -1
  const ghostItem: VimCommandInfo | null = ghostIdx >= 0 ? (matches[ghostIdx] ?? null) : null
  /**
   * Ghost text: complete only the first token (command name); arguments are free
   * text, not guessed. Supports aligned completion when the prefix carries a
   * colon `:`.
   */
  const ghostText = (() => {
    if (isOpenMode || isTerminalMode || isCalcMode || isSearchMode) return null
    if (!ghostItem || value.includes(' ') || value.length === 0) return null
    const typed = value.replace(/^:+/, '')
    if (!typed) return null
    if (!ghostItem.cmd.toLowerCase().startsWith(typed.toLowerCase())) return null
    if (ghostItem.cmd.length <= typed.length) return null
    return ghostItem.cmd.slice(typed.length)
  })()

  // Global keyboard listener Shift+: invokes (the editor's : goes through commandBarFocus's bridge, not here)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore native editable elements currently being typed in
      const target = e.target as HTMLElement | null
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)

      if (isInput) return

      // If a CodeMirror native vim command panel is already shown, hand it over to CodeMirror native handling
      if (document.querySelector('.cm-vim-panel input')) {
        return
      }

      const isColon = e.key === ':' || (e.shiftKey && (e.code === 'Semicolon' || e.key === ';'))
      if (isColon && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        e.stopPropagation()
        // Do not reopen if already open: reopening would clear finishRef, and the editor's vim still holds the waiting command line
        // but never gets the hand-back afterward (focus and vim state fight from then on). While open, : does nothing.
        if (openRef.current) return
        setMode(':')
        setValue('')
        finishRef.current = null
        setSelected(-1)
        setOpen(true)
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [])

  // Register the invocation channel (editor : bridge, and any future caller that wants to invoke the command bar, all go through it)
  useEffect(() => {
    setGlobalCommandBarOpener((opts) => {
      let m: ':' | '/' | '?' = opts?.mode ?? ':'
      let raw = opts?.prefill ?? ''
      if (raw.startsWith(':')) {
        m = ':'
        raw = raw.replace(/^:+/, '')
      } else if (raw.startsWith('/')) {
        m = '/'
        raw = raw.replace(/^\/+/, '')
      } else if (raw.startsWith('?')) {
        m = '?'
        raw = raw.replace(/^\?+/, '')
      }
      setMode(m)
      setValue(raw)
      finishRef.current = opts?.onFinish ?? null
      queryChangeRef.current = opts?.onQueryChange ?? null
      setSelected(-1)
      setOpen(true)
    })
    return () => setGlobalCommandBarOpener(null)
  }, [])

  // After the popup opens, autofocus and keep the background body selection style
  useEffect(() => {
    if (open) {
      preserveCurrentSelection()
      const id = requestAnimationFrame(() => {
        inputRef.current?.focus()
      })
      return () => cancelAnimationFrame(id)
    } else {
      restoreOrClearPreservedSelection()
    }
  }, [open])

  // Live match (Incremental Search): highlight and scroll-locate in real time as input changes
  useEffect(() => {
    if (!open) return
    if (mode === '/' || mode === '?') {
      const q = value.trim()
      if (queryChangeRef.current) {
        queryChangeRef.current(q)
      } else if (q) {
        dispatchBrowseSearch(q, mode === '?', true /* silent */)
      } else {
        browseVimSearch.clear()
      }
      // Keep the input box focused; prevent losing input focus during incremental search due to DOM changes
      if (inputRef.current && document.activeElement !== inputRef.current) {
        inputRef.current.focus({ preventScroll: true })
      }
    }
  }, [open, mode, value])

  /**
   * Close: whichever exit path (Esc, empty backspace, mask click, focus slip),
   * all go through this copy. **Closing in prompt mode = cancel**: hand
   * undefined back to the bridge; the bridge uses vim's own Esc branch to clear
   * the command-line state and return focus to the editor — without this step,
   * one click elsewhere leaves vim stuck at 'command line open', and subsequent
   * keypresses all fall through (this is the source of the 'forgot to switch
   * input box' conflict).
   */
  const close = (committed = false) => {
    closingRef.current = true
    const finish = finishRef.current
    finishRef.current = null
    queryChangeRef.current = null
    try {
      if (!committed) {
        finish?.(undefined)
      }
    } catch {
      // The cancel path does not throw: vim on its side handles the fallback
    }
    // On cancel-close without a confirmed submit, clear browse-mode live search highlight
    if (!committed) {
      browseVimSearch.clear()
    }
    restoreOrClearPreservedSelection()
    setOpen(false)
    setValue('')
    setSelected(-1)
  }

  /**
   * Focus-escape guard:
   * outside clicks are safely closed by handleOutsidePointer, the Esc key exits
   * by handleKeyDown; here we do not actively force close(), to avoid
   * accidentally closing the panel on a tiny focus jitter during incremental
   * matching or DOM linkage.
   */
  const handleInputBlur = (_e: React.FocusEvent<HTMLInputElement>) => {
    if (closingRef.current) return
  }

  const activeMatchRef = useRef<HTMLButtonElement | null>(null)
  const barRef = useRef<HTMLDivElement | null>(null)

  // Click outside to collapse the command box (without a fullscreen background mask, guarantee any outside click collapses naturally and stays interactive)
  useEffect(() => {
    if (!open) return
    const handleOutsidePointer = (e: MouseEvent | TouchEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        close()
      }
    }
    window.addEventListener('mousedown', handleOutsidePointer)
    window.addEventListener('touchstart', handleOutsidePointer)
    return () => {
      window.removeEventListener('mousedown', handleOutsidePointer)
      window.removeEventListener('touchstart', handleOutsidePointer)
    }
  }, [open])

  useEffect(() => {
    activeMatchRef.current?.scrollIntoView({ block: 'nearest' })
  }, [ghostIdx])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const isPrompt = !!finishRef.current

    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
      return
    }

    /*
     * Empty input on backspace = no command to type: exit along the way (same
     * intuition as aborting an empty Vim command line with Backspace). A backspace
     * while composing with the IME deletes composed text, not an exit (isComposing
     * lets it through).
     */
    if (e.key === 'Backspace' && !e.nativeEvent.isComposing && value.length === 0) {
      e.preventDefault()
      e.stopPropagation()
      close()
      return
    }

    // Arrow keys and Ctrl+Vim nav keys (Ctrl+J down, Ctrl+K up) switch among candidates; the selected option scrolls into view automatically
    const isDown = e.key === 'ArrowDown' || (e.ctrlKey && (e.key === 'j' || e.key === 'J'))
    const isUp = e.key === 'ArrowUp' || (e.ctrlKey && (e.key === 'k' || e.key === 'K'))

    if (isDown || isUp) {
      if (isOpenMode && openTargets.length > 0) {
        e.preventDefault()
        e.stopPropagation()
        const n = Math.min(openTargets.length, 40)
        setSelected((s) => (s < 0 ? (isDown ? 0 : n - 1) : (isDown ? s + 1 : s - 1 + n) % n))
        return
      }
      if (isTerminalMode && termOptions.length > 0) {
        e.preventDefault()
        e.stopPropagation()
        const n = termOptions.length
        setSelected((s) => (s < 0 ? (isDown ? 0 : n - 1) : (isDown ? s + 1 : s - 1 + n) % n))
        return
      }
      if (isCalcMode && calcOptions.length > 0) {
        e.preventDefault()
        e.stopPropagation()
        const n = calcOptions.length
        setSelected((s) => (s < 0 ? (isDown ? 0 : n - 1) : (isDown ? s + 1 : s - 1 + n) % n))
        return
      }
      if (!isOpenMode && !isTerminalMode && !isCalcMode && matches.length > 0) {
        e.preventDefault()
        e.stopPropagation()
        const n = matches.length
        setSelected((s) => (s < 0 ? (isDown ? 0 : n - 1) : (isDown ? s + 1 : s - 1 + n) % n))
        return
      }
    }

    // Tab: drop the ghost-preview completion into the input box (command name completed, leave a space for arguments)
    if (e.key === 'Tab' && ghostItem && ghostText !== null) {
      e.preventDefault()
      e.stopPropagation()
      setValue(ghostItem.cmd + ' ')
      setSelected(-1)
      return
    }

    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()

      // Search mode (/ and ?): call browse-mode search directly or hand back to the editor
      if (isSearchMode) {
        const query = value.trim()
        if (isPrompt) {
          const finish = finishRef.current
          finishRef.current = null
          queryChangeRef.current = null
          try {
            finish?.(query)
          } catch {}
          close(true)
          return
        }
        if (query) {
          dispatchBrowseSearch(query, mode === '?', false /* not silent */)
        }
        close(true)
        return
      }

      // :open / :o mode executes the selected target directly (closes immediately after)
      if (isOpenMode) {
        if (openTargets.length > 0) {
          const idx = selected >= 0 && selected < openTargets.length ? selected : 0
          executeTarget(openTargets[idx])
        } else {
          close(false)
        }
        return
      }

      // :terminal mode executes the selected terminal type directly
      if (isTerminalMode) {
        const option = termOptions[selected >= 0 && selected < termOptions.length ? selected : 0]
        const shellArg = option ? option.kind : termArg.trim()
        close(true)
        executeVimCommand('terminal ' + shellArg)
        return
      }

      // :calc mode executes the selected calculator type directly
      if (isCalcMode) {
        const option = calcOptions[selected >= 0 && selected < calcOptions.length ? selected : 0]
        const modeArg = option ? option.kind : calcArg.trim()
        close(true)
        executeVimCommand('calc ' + modeArg)
        return
      }

      // When the arrow-key-selected candidate ≠ entered text, Enter submits the ghost-preview copy (what you see is what you get)
      const typedCmd = value.replace(/^:+/, '').trim()
      const picked =
        selected >= 0 && ghostItem && ghostItem.cmd.toLowerCase() !== typedCmd.toLowerCase()
          ? ghostItem.cmd + ' '
          : value.replace(/^:+/, '')
      const cmd = picked.trim()
      if (!cmd) {
        close(false)
        return
      }
      if (isPrompt) {
        // Editor's : hand back to vim to execute. Close immediately
        const finish = finishRef.current
        finishRef.current = null
        queryChangeRef.current = null
        try {
          finish?.(cmd)
        } catch {
          // vim handles bad input on its own
        }
        close(true)
        return
      }

      // Non-editor mode: close the popup immediately and execute the command
      close(true)
      executeVimCommand(cmd)
    }
  }

  const executeTarget = (target: VimOpenTarget) => {
    const finish = finishRef.current
    finishRef.current = null
    queryChangeRef.current = null
    try {
      finish?.(undefined)
    } catch {}
    close(true)
    try {
      target.action()
    } catch {
      // Fault tolerance
    }
  }

  if (!open) return null

  return (
    <div
      role="dialog"
      aria-label={t('Global Vim command bar')}
      data-command-bar="true"
      className="fixed inset-0 z-[99999] pointer-events-none flex flex-col items-center pt-[10vh]"
    >
      <div
        ref={barRef}
        className="pointer-events-auto flex w-[min(680px,calc(100vw-48px))] flex-col rounded-2xl bg-[color-mix(in_srgb,var(--color-card,#161722)_96%,transparent)] backdrop-blur-2xl border border-line-strong/60 dark:border-white/15 shadow-[0_24px_64px_-8px_rgba(0,0,0,0.65),0_0_0_1px_rgba(255,255,255,0.06)] overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onMouseDown={(e) => {
          // When clicking a candidate button or inline blank, prevent the input box from losing focus unexpectedly
          if (
            e.target !== inputRef.current &&
            (e.target as HTMLElement).tagName !== 'BUTTON' &&
            !(e.target as HTMLElement).closest('button')
          ) {
            e.preventDefault()
          }
        }}
      >
        <div className="flex items-center gap-3 px-4.5 py-3 border-b border-line/35">
          <div
            className={
              'flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-[13px] font-bold select-none border shadow-xs ' +
              (isSearchMode
                ? 'bg-amber-500/15 text-amber-500 border-amber-500/25'
                : 'bg-seal/15 text-seal border-seal/25')
            }
          >
            {mode}
          </div>
          <div className="relative min-w-0 flex-1">
            <input
              ref={inputRef}
              type="text"
              value={value}
              onChange={(e) => {
                let val = e.target.value
                if (mode === ':') {
                  if (val.startsWith(':')) {
                    val = val.replace(/^:+/, '')
                  } else if (val.startsWith('/') && !value) {
                    setMode('/')
                    val = val.replace(/^\/+/, '')
                  } else if (val.startsWith('?') && !value) {
                    setMode('?')
                    val = val.replace(/^\?+/, '')
                  }
                } else {
                  if (val.startsWith(mode)) {
                    val = val.slice(1)
                  } else if (val.startsWith(':') && !value) {
                    setMode(':')
                    val = val.replace(/^:+/, '')
                  }
                }
                setValue(val)
                setSelected(-1)
              }}
              onKeyDown={handleKeyDown}
              onBlur={handleInputBlur}
              placeholder={
                isSearchMode
                  ? t('Enter search text or regex (pinyin supported, press Enter to find)...')
                  : isOpenMode
                  ? t('Search open target: pinyin initials, full pinyin, or Chinese name...')
                  : isTerminalMode
                  ? t('Choose terminal type (powershell, cmd, bash)...')
                  : isCalcMode
                  ? t('Choose calculator type (standard, scientific, programmer)...')
                  : t('Enter command (e.g. w, q, edit, view, browser, fullscreen, wrap, open, calc)...')
              }
              className="w-full bg-transparent text-ink placeholder:text-ink-faint/70 outline-none font-mono text-[14px] border-none p-0 focus:ring-0 leading-normal"
            />
            {/* Ghost completion preview */}
            {ghostText !== null && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 flex items-center overflow-hidden whitespace-pre font-mono text-[14px] text-ink-faint/60"
              >
                <span className="invisible">{value}</span>
                {ghostText}
              </span>
            )}
          </div>
        </div>

        {/*
          Dropdown content: :open / :o candidate list, :terminal candidates, or the plain Vim command completion list
        */}
        {isOpenMode ? (
          <VimOpenDropdown
            targets={openTargets}
            selectedIndex={selected >= 0 ? selected : 0}
            onSelect={executeTarget}
          />
        ) : isTerminalMode ? (
          <VimTerminalDropdown
            filter={termArg}
            selectedIndex={selected >= 0 ? selected : 0}
            onSelect={(opt) => {
              close(true)
              executeVimCommand('terminal ' + opt.kind)
            }}
          />
        ) : isCalcMode ? (
          <VimCalcDropdown
            filter={calcArg}
            selectedIndex={selected >= 0 ? selected : 0}
            onSelect={(opt) => {
              close(true)
              executeVimCommand('calc ' + opt.kind)
            }}
          />
        ) : (
          !isSearchMode && matches.length > 0 && (
            <div className="max-h-[320px] overflow-y-auto p-1.5 flex flex-col gap-0.5">
              {matches.slice(0, 15).map((m, i) => {
                const active = i === ghostIdx
                return (
                  <button
                    key={m.cmd}
                    ref={active ? activeMatchRef : undefined}
                    type="button"
                    className={
                      'flex w-full items-center gap-3 px-3.5 py-2 text-left rounded-lg text-[13px] transition cursor-pointer ' +
                      (active ? 'bg-seal/15 text-seal-light' : 'hover:bg-line/40 text-ink')
                    }
                    onClick={() => {
                      setValue(m.cmd + ' ')
                      setSelected(-1)
                      inputRef.current?.focus()
                    }}
                  >
                    <span
                      className={
                        'shrink-0 font-mono text-[13px] ' +
                        (active ? 'font-semibold text-seal' : 'text-ink font-medium')
                      }
                    >
                      :{m.cmd}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-ink-soft">{t(m.desc)}</span>
                    {m.aliases && m.aliases.length > 0 && (
                      <span className="shrink-0 font-mono text-[10.5px] text-ink-faint">
                        {m.aliases.map((a) => ':' + a).join(' ')}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )
        )}

        {/* Bottom shortcut-key guide */}
        <div className="flex items-center justify-between px-4 py-2 border-t border-line/30 bg-card/35 text-[11px] text-ink-faint select-none">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="font-mono bg-paper/60 px-1 py-0.5 rounded border border-line/50">↑</kbd>{' '}
              <kbd className="font-mono bg-paper/60 px-1 py-0.5 rounded border border-line/50">↓</kbd>{' '}
              <span className="opacity-60">{t('or')}</span>{' '}
              <kbd className="font-mono bg-paper/60 px-1 py-0.5 rounded border border-line/50">Ctrl+J</kbd>{' '}
              <kbd className="font-mono bg-paper/60 px-1 py-0.5 rounded border border-line/50">K</kbd> {t('Switch')}
            </span>
            <span><kbd className="font-mono bg-paper/60 px-1 py-0.5 rounded border border-line/50">Tab</kbd> {t('Complete')}</span>
            <span><kbd className="font-mono bg-paper/60 px-1 py-0.5 rounded border border-line/50">↵</kbd> {t('Execute')}</span>
          </div>
          <span><kbd className="font-mono bg-paper/60 px-1 py-0.5 rounded border border-line/50">Esc</kbd> {t('Close')}</span>
        </div>
      </div>
    </div>
  )
}
