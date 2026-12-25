/**
 * terminalPath: path resolution, working directory maintenance and native Tab completion
 * engine for VS Code / IntelliJ IDEA class integrated terminals.
 */

export function isWindowsPlatform(): boolean {
  if (typeof window !== 'undefined') {
    const win = window as unknown as { unyraNative?: { platform?: string }; mojiNative?: { platform?: string } }
    const plat = win.unyraNative?.platform || win.mojiNative?.platform
    if (plat) return plat === 'win32'
  }
  return typeof navigator !== 'undefined' && /win/i.test(navigator.userAgent || '')
}

/** Normalize path display and comparison */
export function normalizeTerminalPath(p: string, isWin = isWindowsPlatform()): string {
  if (!p) return ''
  let trimmed = p.trim()
  if (isWin) {
    trimmed = trimmed.replace(/\//g, '\\')
    // Normalize drive letter to uppercase (e:\ → E:\)
    trimmed = trimmed.replace(/^([a-zA-Z]):\\?/, (_m, d) => `${d.toUpperCase()}:\\`)
    // Strip trailing redundant backslashes (but keep root drive like E:\)
    if (/^[A-Z]:\\.+/.test(trimmed)) {
      trimmed = trimmed.replace(/\\+$/, '')
    }
    return trimmed
  }
  // POSIX
  trimmed = trimmed.replace(/\\/g, '/')
  if (trimmed.length > 1 && trimmed.endsWith('/')) {
    trimmed = trimmed.replace(/\/+$/, '')
  }
  return trimmed
}

/** Resolve a cd target path to an absolute path */
export function resolveCdTarget(
  currentCwd: string,
  rawTarget: string,
  homeDir = '',
  isWin = isWindowsPlatform(),
): string {
  let target = rawTarget.trim()
  // Strip the Windows CMD /d parameter
  if (/^\/d\s+/i.test(target)) {
    target = target.replace(/^\/d\s+/i, '').trim()
  }
  // Strip paired leading/trailing quotes
  if ((target.startsWith('"') && target.endsWith('"')) || (target.startsWith("'") && target.endsWith("'"))) {
    target = target.slice(1, -1).trim()
  }

  // 1. Empty or ~: switch to the user home directory
  if (!target || target === '~') {
    return normalizeTerminalPath(homeDir || currentCwd, isWin)
  }

  // 2. Windows drive switch (e.g. D:, d:, E:)
  if (isWin && /^[a-zA-Z]:$/i.test(target)) {
    return `${target[0].toUpperCase()}:\\`
  }

  // 3. Switch to root directory (/ or \)
  if (target === '/' || target === '\\') {
    if (isWin) {
      const drive = (currentCwd.match(/^([a-zA-Z]):/) || [])[1] || 'C'
      return `${drive.toUpperCase()}:\\`
    }
    return '/'
  }

  // 4. Absolute path
  const isAbs = isWin
    ? /^[a-zA-Z]:[\\/]/.test(target) || /^\\\\/.test(target)
    : target.startsWith('/')

  if (isAbs) {
    return normalizeTerminalPath(target, isWin)
  }

  // 5. Relative path (including .. and .)
  const base = currentCwd || (isWin ? 'C:\\' : '/')
  const parts = base.split(/[\\/]/).filter(Boolean)
  const targetSegs = target.split(/[\\/]/).filter(Boolean)

  for (const seg of targetSegs) {
    if (seg === '.') continue
    if (seg === '..') {
      if (parts.length > 1 || (!isWin && parts.length > 0)) {
        parts.pop()
      }
    } else {
      parts.push(seg)
    }
  }

  if (isWin) {
    if (parts.length === 1 && /^[a-zA-Z]:$/i.test(parts[0])) {
      return `${parts[0].toUpperCase()}\\`
    }
    const drive = parts[0]?.toUpperCase().endsWith(':') ? parts[0].toUpperCase() : `${parts[0]?.toUpperCase()}:`
    const rest = parts.slice(1).join('\\')
    return rest ? `${drive}\\${rest}` : `${drive}\\`
  }

  return '/' + parts.join('/')
}

/** Format the native Shell error message when cd fails */
export function formatCdError(target: string, shell: 'powershell' | 'cmd' | 'bash'): string {
  if (shell === 'powershell') {
    return `Set-Location : Cannot find path "${target}" because it does not exist.`
  }
  if (shell === 'cmd') {
    return 'The system cannot find the path specified.'
  }
  return `bash: cd: ${target}: No such file or directory`
}

export interface TabCompletionResult {
  tokenStart: number
  tokenEnd: number
  candidates: string[]
  prefix: string
}

/**
 * Terminal dynamic Tab completion: smart-sniff the input lexeme before the cursor and the
 * physical file system
 */
export async function computeTabCompletions(
  inputVal: string,
  cursorPos: number,
  currentCwd: string,
  isWin = isWindowsPlatform(),
): Promise<TabCompletionResult | null> {
  if (cursorPos < 0 || cursorPos > inputVal.length) return null

  // Extract the text before the cursor
  const beforeCursor = inputVal.slice(0, cursorPos)

  // Find the start of the current word (accounting for unclosed quotes or spaces)
  let tokenStart = 0
  let inQuote: '"' | "'" | null = null
  for (let i = 0; i < beforeCursor.length; i++) {
    const ch = beforeCursor[i]
    if (ch === '"' || ch === "'") {
      if (inQuote === ch) {
        inQuote = null
      } else if (!inQuote) {
        inQuote = ch
        tokenStart = i
      }
    } else if (ch === ' ' && !inQuote) {
      tokenStart = i + 1
    }
  }

  const rawToken = beforeCursor.slice(tokenStart)
  const cleanToken = rawToken.replace(/^["']/, '')
  const tokenEnd = cursorPos

  // Split the directory part and the filename/prefix part
  const lastSepIdx = Math.max(cleanToken.lastIndexOf('\\'), cleanToken.lastIndexOf('/'))

  let dirPart = ''
  let filePrefix = cleanToken
  if (lastSepIdx >= 0) {
    dirPart = cleanToken.slice(0, lastSepIdx)
    filePrefix = cleanToken.slice(lastSepIdx + 1)
  }

  // Compute the absolute path used to list the directory contents
  let lookupDir = currentCwd
  if (dirPart) {
    lookupDir = resolveCdTarget(currentCwd, dirPart, '', isWin)
  }

  const win = typeof window !== 'undefined' ? (window as unknown as { unyraNative?: any; mojiNative?: any }) : null
  const filesApi = win?.unyraNative?.files ?? win?.unyraNative?.base?.files ?? win?.mojiNative?.files ?? null

  if (!filesApi?.list) return null

  try {
    const res = await filesApi.list(lookupDir, { trusted: true })
    if (!res || !res.ok || !Array.isArray(res.entries)) return null

    const lowerPrefix = filePrefix.toLowerCase()
    const matches = res.entries.filter((e: { name: string }) =>
      e.name.toLowerCase().startsWith(lowerPrefix),
    )

    if (matches.length === 0) return null

    // Directories sort first, then alphabetical
    matches.sort((a: { isDirectory: boolean; name: string }, b: { isDirectory: boolean; name: string }) => {
      if (a.isDirectory && !b.isDirectory) return -1
      if (!a.isDirectory && b.isDirectory) return 1
      return a.name.localeCompare(b.name)
    })

    const candidates: string[] = matches.map((m: { name: string; isDirectory: boolean }) => {
      const sep = isWin ? '\\' : '/'
      const fullPathPart = dirPart ? `${dirPart}${sep}${m.name}` : m.name
      const suffix = m.isDirectory ? sep : ''
      const completed = `${fullPathPart}${suffix}`
      // If it contains a space and the original input has no quotes, wrap it in quotes
      if (completed.includes(' ') && !rawToken.startsWith('"') && !rawToken.startsWith("'")) {
        return `"${completed}"`
      }
      return completed
    })

    return {
      tokenStart,
      tokenEnd,
      candidates,
      prefix: filePrefix,
    }
  } catch {
    return null
  }
}
