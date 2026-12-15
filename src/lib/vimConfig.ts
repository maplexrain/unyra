import { Vim } from '@replit/codemirror-vim'
import { native } from './native'

/**
 * Ensure the Vim config file (.vimrc) exists in the user directory (create a standard
 * commented template if absent), and return its absolute path.
 */
export async function ensureVimConfigFile(): Promise<string | null> {
  try {
    const bridge = native()
    if (bridge?.local?.ensureVimConfig) {
      const res = await bridge.local.ensureVimConfig()
      if (res.ok && res.path) {
        return res.path
      }
    }
  } catch {
    // Ignore exceptions, fall back gracefully
  }
  return null
}

/**
 * Parse and apply a single-line vimrc rule to the Vim global instance.
 */
export function applyVimrcLine(line: string): void {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('"') || trimmed.startsWith('#')) return

  // Strip trailing quote comments
  let code = trimmed
  const quoteIdx = code.indexOf('"')
  if (quoteIdx !== -1) {
    code = code.slice(0, quoteIdx).trim()
  }
  if (!code) return

  const tokens = code.split(/\s+/)
  if (tokens.length === 0) return
  const cmd = tokens[0].toLowerCase()

  try {
    // 1. Key mapping (map / noremap): strictly distinguish non-recursive from recursive mapping, preventing same-key recursion loops
    const isNoremap = cmd.includes('noremap')
    const mapFn = isNoremap ? Vim.noremap : Vim.map

    // Clean the rhs: filter trailing fold commands CodeMirror-Vim doesn't support (e.g. the zv in nzzzv / Nzzzv),
    // keep the core motions and smooth centering (nzz / Nzz), avoiding key blocking from unrecognized key sequences
    const sanitizeRhs = (rhs: string): string => {
      if (rhs.endsWith('zv')) return rhs.slice(0, -2)
      return rhs
    }

    if (cmd === 'inoremap' || cmd === 'imap') {
      if (tokens.length >= 3) mapFn(tokens[1], sanitizeRhs(tokens[2]), 'insert')
    } else if (cmd === 'nnoremap' || cmd === 'nmap') {
      if (tokens.length >= 3) mapFn(tokens[1], sanitizeRhs(tokens[2]), 'normal')
    } else if (cmd === 'vnoremap' || cmd === 'vmap') {
      if (tokens.length >= 3) mapFn(tokens[1], sanitizeRhs(tokens[2]), 'visual')
    } else if (cmd === 'cnoremap' || cmd === 'cmap') {
      if (tokens.length >= 3) mapFn(tokens[1], sanitizeRhs(tokens[2]), 'command')
    } else if (cmd === 'noremap' || cmd === 'map') {
      if (tokens.length >= 3) mapFn(tokens[1], sanitizeRhs(tokens[2]), 'normal')
    }
    // 2. Unmap (unmap)
    else if (cmd === 'iunmap') {
      if (tokens.length >= 2) Vim.unmap(tokens[1], 'insert')
    } else if (cmd === 'nunmap') {
      if (tokens.length >= 2) Vim.unmap(tokens[1], 'normal')
    } else if (cmd === 'vunmap') {
      if (tokens.length >= 2) Vim.unmap(tokens[1], 'visual')
    } else if (cmd === 'cunmap') {
      if (tokens.length >= 2) Vim.unmap(tokens[1], 'command')
    } else if (cmd === 'unmap') {
      if (tokens.length >= 2) Vim.unmap(tokens[1], 'normal')
    }
    // 3. Option setting (set)
    else if (cmd === 'set') {
      for (let i = 1; i < tokens.length; i++) {
        const item = tokens[i]
        if (!item) continue
        if (item.startsWith('no')) {
          const opt = item.slice(2)
          try {
            Vim.setOption(opt, false)
          } catch {
            // Ignore unrecognized options
          }
        } else if (item.includes('=')) {
          const [key, val] = item.split('=')
          const num = Number(val)
          try {
            Vim.setOption(key, isNaN(num) ? val : num)
          } catch {
            // Ignore unrecognized options
          }
        } else {
          try {
            Vim.setOption(item, true)
          } catch {
            // Ignore unrecognized options
          }
        }
      }
    }
  } catch {
    // Tolerance: a single-instruction error doesn't abort parsing the whole file
  }
}

/**
 * Apply the whole vimrc text to the Vim instance line by line.
 */
export function applyVimrc(text: string): void {
  try {
    Vim.mapclear('insert')
    Vim.mapclear('normal')
    Vim.mapclear('visual')
    Vim.mapclear('command')
  } catch {
    // Ignore exceptions
  }

  const lines = text.split(/\r?\n/)
  for (const line of lines) {
    applyVimrcLine(line)
  }
}

/**
 * Read the local ~/.vimrc and parse/execute it (or apply the passed-in text directly).
 */
export async function loadAndApplyVimrc(content?: string): Promise<void> {
  if (typeof content === 'string') {
    applyVimrc(content)
    return
  }

  try {
    const configPath = await ensureVimConfigFile()
    if (!configPath) return
    const bridge = native()
    if (bridge?.local?.read) {
      const res = await bridge.local.read(configPath)
      if (res.ok && typeof res.content === 'string') {
        applyVimrc(res.content)
      }
    }
  } catch {
    // Ignore exceptions
  }
}
