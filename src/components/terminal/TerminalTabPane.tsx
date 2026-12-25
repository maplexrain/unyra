/**
 * TerminalTabPane: VS Code / IntelliJ IDEA-grade native integrated terminal workbench.
 *
 * Core features:
 * 1. One terminal per tab: internal terminal sub-tabs removed entirely; one terminal per top-level
 *    tab, fully merged into the workspace;
 * 2. Full color follows the system theme: background, text, prompt and ANSI syntax highlight
 *    adapt seamlessly to light / dark mode;
 * 3. Dynamic title and live running state: idle shows the index and Shell type (e.g. 1: pwsh),
 *    running shows the command and state in real time;
 * 4. Real system working path: connected to the real physical CWD, supports cd smart jump,
 *    relative paths and Windows drive switching (D:, E:);
 * 5. Real tab directory and file completion: pressing Tab dynamically scans the current physical
 *    working directory and completes file names in place with cycle rotation;
 * 6. Real native interaction contract: Ctrl+C interrupt / selection copy, Ctrl+L clear screen,
 *    Up/Down history roll, in-line caret precise sync;
 * 7. Millisecond duplex streaming output: block-by-block real-time streaming print, tracks PID
 *    live and Ctrl+C interrupts the task tree;
 * 8. Chinese encoding protection: eliminates Chinese garbling once and for all.
 */

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { renderAnsiText } from './ansi'
import {
  formatCdError,
  isWindowsPlatform,
  normalizeTerminalPath,
  resolveCdTarget,
} from './terminalPath'
import type { ShellKind } from '../../learn/types/tabs'
import {
  appendTerminalOutput,
  getNativeFiles,
  getNativeProcess,
  startStreamingCommand,
  type StreamingExecutionHandle,
} from './terminalRunner'
import { useTerminalKeyNav } from './useTerminalKeyNav'
import { renderHighlightedInput } from './terminalHighlight'
import { setTerminalMeta, unregisterTerminalMeta } from './terminalRegistry'
import { t } from '../../i18n'

export interface TerminalTabPaneProps {
  tabId?: string
  termId?: string
  shell?: ShellKind
  active?: boolean
  onToast?: (msg: string) => void
}

export interface TerminalSession {
  id: string
  title: string
  shell: ShellKind
  cwd: string
  lines: string[]
  inputVal: string
  cursorPos: number
  history: string[]
  historyIdx: number
  runningPid: string | null
}

export default function TerminalTabPane({
  tabId: _tabId,
  termId,
  shell: propShell,
  active = true,
  onToast: _onToast,
}: TerminalTabPaneProps) {
  const isWindows = isWindowsPlatform()
  const effectiveTermId = termId || '1'
  const targetShell: ShellKind = propShell || (isWindows ? 'powershell' : 'bash')
  const shortShell = targetShell === 'powershell' ? 'pwsh' : targetShell

  const homeDirRef = useRef<string>('')
  const handleRef = useRef<StreamingExecutionHandle | null>(null)

  // Terminal session state (single terminal instance)
  const [session, setSession] = useState<TerminalSession>(() => {
    const startupBanner =
      targetShell === 'powershell' && isWindows
        ? 'Windows PowerShell\nCopyright (C) Microsoft Corporation. All rights reserved.\n'
        : targetShell === 'cmd' && isWindows
        ? 'Microsoft Windows [Version 10.0]\n(c) Microsoft Corporation. All rights reserved.\n'
        : 'Unyra Integrated Terminal (x86_64-pc-none)\n'

    return {
      id: effectiveTermId,
      title: `${effectiveTermId}: ${shortShell}`,
      shell: targetShell,
      cwd: '',
      lines: [startupBanner],
      inputVal: '',
      cursorPos: 0,
      history: [],
      historyIdx: -1,
      runningPid: null,
    }
  })

  const outputScrollRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)

  // Initialize: fetch the host's real system working directory and registration metadata
  useEffect(() => {
    let unmounted = false

    setTerminalMeta(effectiveTermId, {
      termId: effectiveTermId,
      shell: session.shell,
      title: session.title,
      runningPid: session.runningPid,
      currentCommand: null,
    })

    // Destroy and clear any leftover browse-mode virtual caret
    document
      .querySelectorAll('.moji-browse-virtual-cursor, .moji-browse-cursor-trail')
      .forEach((el) => el.remove())

    async function initSystemContext() {
      try {
        const win = window as unknown as { unyraNative?: { storage?: { info: () => Promise<any> } } }
        const info = await win?.unyraNative?.storage?.info?.()
        if (unmounted || !info) return
        homeDirRef.current = info.homedir || ''
        const realCwd = normalizeTerminalPath(info.cwd || info.root || info.homedir || '', isWindows)
        if (realCwd) {
          setSession((s) => (!s.cwd ? { ...s, cwd: realCwd } : s))
        }
      } catch {}
    }
    void initSystemContext()

    return () => {
      unmounted = true
      unregisterTerminalMeta(effectiveTermId)
    }
  }, [effectiveTermId, isWindows])

  // Release all unfinished execution handles when the component unmounts
  useEffect(() => {
    return () => {
      if (handleRef.current) {
        void handleRef.current.abort()
        handleRef.current = null
      }
    }
  }, [])

  // Auto-scroll to the latest output
  const scrollToBottom = useCallback(() => {
    if (outputScrollRef.current) {
      outputScrollRef.current.scrollTop = outputScrollRef.current.scrollHeight
    }
  }, [])

  useEffect(() => {
    scrollToBottom()
  }, [session.lines, session.inputVal, session.runningPid, scrollToBottom])

  // Click anywhere in the terminal screen to focus the virtual input box
  const focusTerminal = () => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed) {
      inputRef.current?.focus()
    }
  }

  useEffect(() => {
    if (active) {
      inputRef.current?.focus()
      scrollToBottom()
      document
        .querySelectorAll('.moji-browse-virtual-cursor, .moji-browse-cursor-trail')
        .forEach((el) => el.remove())
    } else {
      inputRef.current?.blur()
    }
  }, [active, scrollToBottom])

  // Compute the Prompt
  const getPromptString = (s: TerminalSession) => {
    const pathStr = s.cwd || (isWindows ? 'C:\\' : '~')
    if (s.shell === 'powershell') {
      return `PS ${pathStr}> `
    }
    if (s.shell === 'cmd') {
      return `${pathStr}> `
    }
    const base = pathStr.split(/[\\/]/).pop() || pathStr
    return `${base} $ `
  }

  // Terminate the running command or clear the current input (Ctrl+C)
  const handleInterrupt = async () => {
    keyNav.resetTabCycle()

    if (handleRef.current) {
      const h = handleRef.current
      handleRef.current = null
      await h.abort()
      setSession((s) => ({
        ...s,
        runningPid: null,
        lines: appendTerminalOutput(s.lines, '^C\n'),
        inputVal: '',
        cursorPos: 0,
      }))
      setTerminalMeta(effectiveTermId, {
        runningPid: null,
        currentCommand: null,
        title: `${effectiveTermId}: ${shortShell}`,
      })
    } else if (session.runningPid) {
      const np = getNativeProcess()
      try {
        await np?.stop(session.runningPid, { force: true })
      } catch {}
      setSession((s) => ({
        ...s,
        runningPid: null,
        lines: appendTerminalOutput(s.lines, '^C\n'),
        inputVal: '',
        cursorPos: 0,
      }))
      setTerminalMeta(effectiveTermId, {
        runningPid: null,
        currentCommand: null,
        title: `${effectiveTermId}: ${shortShell}`,
      })
    } else {
      // Native terminal intuition: with no active task, Ctrl+C prints ^C and a new line for a fresh Prompt
      setSession((s) => ({
        ...s,
        lines: [...s.lines, `${getPromptString(s)}${s.inputVal}^C\n`],
        inputVal: '',
        cursorPos: 0,
      }))
    }
    setTimeout(() => inputRef.current?.focus(), 10)
  }

  // Execute command
  const executeCommand = async (rawCmd: string) => {
    keyNav.resetTabCycle()
    const cmd = rawCmd
    const trimmed = cmd.trim()
    const prompt = getPromptString(session)

    // Built-in command support: clear / cls
    if (trimmed === 'clear' || trimmed === 'cls') {
      setSession((s) => ({
        ...s,
        lines: [],
        inputVal: '',
        cursorPos: 0,
        history: trimmed ? [...s.history, trimmed] : s.history,
        historyIdx: -1,
      }))
      return
    }

    if (!trimmed) {
      setSession((s) => ({
        ...s,
        lines: [...s.lines, `${prompt}\n`],
        inputVal: '',
        cursorPos: 0,
      }))
      return
    }

    // Record the Prompt line and update command history
    const commandLine = `${prompt}${cmd}\n`
    setSession((s) => ({
      ...s,
      lines: [...s.lines, commandLine],
      inputVal: '',
      cursorPos: 0,
      history: [...s.history, trimmed],
      historyIdx: -1,
    }))

    // Native tracking of directory change cd or Windows drive switch (e.g. D:)
    const isDriveSwitch = isWindows && /^[a-zA-Z]:$/i.test(trimmed)
    const isCd = /^\s*cd(\s+.*)?$/i.test(trimmed) || isDriveSwitch

    if (isCd) {
      const targetParam = isDriveSwitch ? trimmed : trimmed.replace(/^\s*cd\s*/i, '').trim()
      const targetPath = resolveCdTarget(
        session.cwd,
        targetParam,
        homeDirRef.current,
        isWindows,
      )

      // Verify the target physical directory exists and is a directory
      const files = getNativeFiles()
      let isValidDir = false
      if (files?.stat) {
        try {
          const st = await files.stat(targetPath, { trusted: true })
          isValidDir = Boolean(st?.ok && st?.exists && st?.stat?.isDirectory)
        } catch {
          isValidDir = false
        }
      } else {
        isValidDir = true
      }

      if (isValidDir) {
        setSession((s) => ({
          ...s,
          cwd: targetPath,
          runningPid: null,
        }))
      } else {
        const errText = formatCdError(targetParam, session.shell)
        setSession((s) => ({
          ...s,
          lines: [...s.lines, `${errText}\n`],
          runningPid: null,
        }))
      }
      return
    }

    // Update tab state to running; the title shows the command
    const curCmdName = trimmed.slice(0, 24)
    setTerminalMeta(effectiveTermId, {
      title: `${effectiveTermId}: ${curCmdName}`,
      currentCommand: curCmdName,
    })

    // Start native streaming execution
    const handle = await startStreamingCommand({
      shell: session.shell,
      cmd: trimmed,
      cwd: session.cwd,
      onData: (chunk) => {
        setSession((s) => ({
          ...s,
          lines: appendTerminalOutput(s.lines, chunk),
        }))
      },
      onExit: (_code, _signal) => {
        handleRef.current = null
        setSession((s) => ({
          ...s,
          runningPid: null,
        }))
        setTerminalMeta(effectiveTermId, {
          runningPid: null,
          currentCommand: null,
          title: `${effectiveTermId}: ${shortShell}`,
        })
        setTimeout(() => inputRef.current?.focus(), 10)
      },
      onError: (errMsg) => {
        handleRef.current = null
        setSession((s) => ({
          ...s,
          runningPid: null,
          lines: appendTerminalOutput(s.lines, `\n[Error] ${errMsg}\n`),
        }))
        setTerminalMeta(effectiveTermId, {
          runningPid: null,
          currentCommand: null,
          title: `${effectiveTermId}: ${shortShell}`,
        })
        setTimeout(() => inputRef.current?.focus(), 10)
      },
    })

    if (handle) {
      handleRef.current = handle
      setSession((s) => ({
        ...s,
        runningPid: handle.processId,
      }))
      setTerminalMeta(effectiveTermId, {
        runningPid: handle.processId,
        currentCommand: curCmdName,
        title: `${effectiveTermId}: ${curCmdName}`,
      })
    }
  }

  // Wrap single session and useTerminalKeyNav compatibly
  const setSessionsWrapper: Dispatch<SetStateAction<TerminalSession[]>> = useCallback((updater) => {
    setSession((prev) => {
      const arr = typeof updater === 'function' ? updater([prev]) : updater
      return arr[0] || prev
    })
  }, [])

  // Keyboard and input sync hook
  const keyNav = useTerminalKeyNav({
    activeSession: session,
    setSessions: setSessionsWrapper,
    isWindows,
    onExecute: (cmd) => void executeCommand(cmd),
    onInterrupt: () => void handleInterrupt(),
    onClearScreen: () => setSession((s) => ({ ...s, lines: [] })),
    onBlur: () => {
      inputRef.current?.blur()
      window.focus()
    },
  })

  return (
    <div
      data-terminal-pane="true"
      data-no-browse-vim="true"
      onClick={focusTerminal}
      className="flex h-full w-full flex-col bg-card text-ink font-mono text-[13px] leading-[1.35] select-text overflow-hidden"
    >
      {/* Terminal screen output stream */}
      <div
        ref={outputScrollRef}
        className="flex-1 overflow-y-auto px-4 py-3 leading-[1.4] selection:bg-seal/20 dark:selection:bg-sky-500/30 selection:text-ink-strong scrollbar-thin"
      >
        {session.lines.map((chunk, idx) => (
          <div key={idx} className="whitespace-pre-wrap break-all font-mono">
            {renderAnsiText(chunk)}
          </div>
        ))}

        {/* Screen active state: native terminal cursor while running; idle shows Prompt and colored highlighted input */}
        {session.runningPid ? (
          <div className="flex items-center text-ink-soft font-mono mt-1 select-none">
            <span className="inline-block w-2 h-4.5 bg-ink text-paper animate-pulse mr-2" />
            <span className="text-xs text-ink-faint">
              {t('{0} is running · press Ctrl+C to interrupt', session.title)}
            </span>
          </div>
        ) : (
          <div className="flex items-start whitespace-pre-wrap break-all font-mono">
            <span className="text-seal dark:text-sky-400 font-semibold shrink-0">
              {getPromptString(session)}
            </span>
            <span className="relative flex-1 min-w-[20px]">
              {renderHighlightedInput(session.inputVal, session.cursorPos)}
            </span>
          </div>
        )}
      </div>

      {/* Hidden transparent key-capture area */}
      <textarea
        ref={inputRef}
        data-terminal-input="true"
        value={session.inputVal}
        onChange={keyNav.handleInputChange}
        onKeyDown={keyNav.handleKeyDown}
        onSelect={keyNav.handleSelect}
        className="absolute -top-[9999px] -left-[9999px] opacity-0 h-0 w-0 pointer-events-none"
        autoFocus
        spellCheck={false}
      />
    </div>
  )
}
