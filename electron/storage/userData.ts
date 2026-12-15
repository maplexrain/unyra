import os from 'node:os'
import path from 'node:path'

let customUserDataDir: string | null = null

/** Set a custom user data directory (used when a web server or script specifies the data dir) */
export function setUserDataDir(dir: string): void {
  customUserDataDir = dir
}

/**
 * Get the current user data directory.
 *
 * Precedence:
 * 1. Custom directory set (via setUserDataDir or a CLI argument);
 * 2. The path provided by app.getPath('userData') in the Electron runtime;
 * 3. Standalone Node.js runtime falls back per OS convention (Win: %APPDATA%/unyra, Mac: ~/Library/Application Support/unyra, Linux: ~/.config/unyra).
 */
export function getUserDataDir(): string {
  if (customUserDataDir) return customUserDataDir
  try {
    // Check whether running in the Electron runtime
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron')
    if (electron?.app?.getPath) {
      return electron.app.getPath('userData')
    }
  } catch {
    // In a plain Node.js server environment
  }

  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'unyra')
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'unyra')
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'unyra')
}
