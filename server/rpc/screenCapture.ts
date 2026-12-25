/** Desktop screenshot helper shared by /api/tools/capture-screen and the RPC dispatcher. */
export async function captureDesktopScreen(): Promise<{ ok: boolean; dataUrl?: string; error?: string }> {
  // 1. If the microservice runs in the Electron hybrid environment, prefer desktopCapturer
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron')
    if (electron?.desktopCapturer?.getSources) {
      const primaryDisplay = electron.screen?.getPrimaryDisplay?.()
      const width = primaryDisplay?.bounds?.width || 1920
      const height = primaryDisplay?.bounds?.height || 1080
      const scale = primaryDisplay?.scaleFactor || 1
      const sources = await electron.desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: Math.round(width * scale), height: Math.round(height * scale) },
      })
      if (sources && sources[0]?.thumbnail && !sources[0].thumbnail.isEmpty()) {
        return { ok: true, dataUrl: sources[0].thumbnail.toDataURL() }
      }
    }
  } catch {
    // Plain Node.js service environment
  }

  // 2. On Windows: capture a high-resolution screenshot via PowerShell
  if (process.platform === 'win32') {
    try {
      const { execFile } = await import('node:child_process')
      const script = `
Add-Type -AssemblyName System.Windows.Forms;
Add-Type -AssemblyName System.Drawing;
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds;
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height;
$g = [System.Drawing.Graphics]::FromImage($bmp);
$g.CopyFromScreen($b.X, $b.Y, 0, 0, $b.Size);
$ms = New-Object System.IO.MemoryStream;
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png);
$g.Dispose();
$bmp.Dispose();
$str = [Convert]::ToBase64String($ms.ToArray());
$ms.Dispose();
Write-Output $str;
`
      return await new Promise<{ ok: boolean; dataUrl?: string; error?: string }>((resolve) => {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
          { maxBuffer: 40 * 1024 * 1024, timeout: 6000 },
          (err, stdout) => {
            if (err) {
              resolve({ ok: false, error: err.message })
              return
            }
            const raw = stdout ? stdout.trim().split('\n').pop()?.trim() || '' : ''
            if (raw.length > 500) {
              resolve({ ok: true, dataUrl: `data:image/png;base64,${raw}` })
            } else {
              resolve({ ok: false, error: 'Screenshot data is empty' })
            }
          },
        )
      })
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'The screenshot service failed' }
    }
  }

  return { ok: false, error: 'The server could not capture the desktop; use browser screen sharing instead' }
}