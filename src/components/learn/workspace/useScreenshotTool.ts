import { useCallback, useState } from 'react'
import { native } from '../../../lib/native'
import { useShortcut } from '../../../lib/useShortcut'
import { t } from '../../../i18n'

/** Host capabilities required by the screenshot tool */
export interface ScreenshotToolDeps {
  onToast: (msg: string) => void
}

/* ---------- Utility toolbox: screen capture ---------- */
export function useScreenshotTool({ onToast }: ScreenshotToolDeps) {
  const [screenshotImage, setScreenshotImage] = useState<string | null>(null)
  const [isCapturing, setIsCapturing] = useState(false)

  const handleStartScreenshot = useCallback(async () => {
    if (isCapturing) return
    setIsCapturing(true)
    try {
      const bridge = native()
      // 1. Electron desktop: prefer raising the system-level full-screen capture window
      if (bridge.tools?.openScreenshot) {
        const res = await bridge.tools.openScreenshot()
        if (!res.ok) {
          onToast(res.error || t('Could not start screenshot'))
        }
        return
      }

      // 2. WebUI mode: capture via server / browser and raise a full-screen editor in the workspace
      if (bridge.tools?.captureScreen) {
        const res = await bridge.tools.captureScreen()
        if (res.ok) {
          setScreenshotImage(res.dataUrl)
        } else {
          onToast(res.error || t('Could not capture screenshot'))
        }
      } else {
        onToast(t('Screen capture is not supported in this environment'))
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : t('Screenshot failed to start'))
    } finally {
      setIsCapturing(false)
    }
  }, [isCapturing, onToast])

  // The screenshot tool shortcut opens per the user binding (default F1; system-level hotkey sync, see lib/shortcuts)
  useShortcut('tools.screenshot', { down: handleStartScreenshot })

  return { screenshotImage, setScreenshotImage, isCapturing, handleStartScreenshot }
}
