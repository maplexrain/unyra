import { execFile } from 'node:child_process'
import { t } from '../i18n'

/**
 * Get the name of the app currently focused by the system (window / process name).
 *
 * 1. If the current app (BrowserWindow) is focused, return the app's own name directly.
 * 2. If focus moved to an external window:
 *    - Windows: query the process name and window title for GetForegroundWindow asynchronously via PowerShell;
 *    - macOS: query the frontmost process name via osascript;
 *    - Linux: query via xdotool/xprop;
 *    - fall back safely on timeout or failure; never hang.
 */
export async function getFocusedAppName(): Promise<string> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron')
    const focusedWin = electron?.BrowserWindow?.getFocusedWindow?.()
    if (focusedWin && !focusedWin.isDestroyed?.()) {
      return t('Unyra (current learning app)')
    }
  } catch {
    // not running in electron or no window
  }

  if (process.platform === 'win32') {
    return new Promise<string>((resolve) => {
      const psScript = `
$sig = @'
[DllImport("user32.dll")]
public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")]
public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
[DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder lpString, int nMaxCount);
'@
try {
  $type = Add-Type -MemberDefinition $sig -Name ("Win" + (Get-Random)) -Namespace Win32 -PassThru
  $hwnd = $type::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) { '${t('Unknown app')}' ; exit }
  $pidVal = 0
  $type::GetWindowThreadProcessId($hwnd, [ref]$pidVal)
  $proc = Get-Process -Id $pidVal -ErrorAction SilentlyContinue
  $sb = New-Object System.Text.StringBuilder 256
  $null = $type::GetWindowText($hwnd, $sb, 256)
  $pName = if ($proc) { $proc.ProcessName } else { '' }
  $wTitle = $sb.ToString().Trim()
  if ($pName -and $wTitle) { "$pName ($wTitle)" }
  elseif ($pName) { $pName }
  elseif ($wTitle) { $wTitle }
  else { '${t('Unknown app')}' }
} catch {
  '${t('Unknown app')}'
}
`
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        { timeout: 3000, windowsHide: true },
        (err, stdout) => {
          if (err || !stdout) {
            resolve(t('Unknown app'))
          } else {
            const res = stdout.trim()
            resolve(res || t('Unknown app'))
          }
        },
      )
    })
  }

  if (process.platform === 'darwin') {
    return new Promise<string>((resolve) => {
      execFile(
        'osascript',
        ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true'],
        { timeout: 2000 },
        (err, stdout) => {
          if (err || !stdout) {
            resolve(t('Unknown app'))
          } else {
            resolve(stdout.trim() || t('Unknown app'))
          }
        },
      )
    })
  }

  return t('External app')
}
