import { useEffect, useState } from 'react'
import { native } from '../../lib/native'
import ScreenshotEditor from './screenshot/ScreenshotEditor'
import type { PinnedItemData } from './screenshot/types'

export default function ScreenshotApp() {
  const [imageSrc, setImageSrc] = useState<string | null>(null)
  const [sessionKey, setSessionKey] = useState(0)

  useEffect(() => {
    const bridge = native()

    // 1. On page mount, fetch the full-resolution desktop image captured by the main process
    const fetchImage = async () => {
      try {
        if (bridge.tools?.getScreenshotImage) {
          const data = await bridge.tools.getScreenshotImage()
          if (data) {
            setImageSrc(data)
            setSessionKey((k) => k + 1)
          }
        }
      } catch {}
    }
    void fetchImage()

    // 2. Listen for real-time injected pushes on every later capture (reuse the always-on standby window to remove window-open and page-reload latency)
    const unsub = bridge.tools?.onScreenshotUpdate?.((payload) => {
      if (payload && payload.imageSrc) {
        setImageSrc(payload.imageSrc)
        setSessionKey((k) => k + 1)
      }
    })

    return () => unsub?.()
  }, [])

  const handleReady = () => {
    // After the first frame is drawn, notify the main process to show the window explicitly, removing any flicker
    const bridge = native()
    bridge.tools?.notifyScreenshotReady?.()
  }

  const handleClose = () => {
    const bridge = native()
    bridge.tools?.closeScreenshot?.()
  }

  const handlePin = (pinned: PinnedItemData) => {
    const bridge = native()
    bridge.tools?.pinScreenshot?.(pinned)
  }

  const handleToast = (msg: string) => {
    console.log('[Screenshot]', msg)
  }

  if (!imageSrc) {
    return <div className="fixed inset-0 bg-transparent" />
  }

  return (
    <ScreenshotEditor
      key={sessionKey}
      imageSrc={imageSrc}
      onReady={handleReady}
      onClose={handleClose}
      onPin={handlePin}
      onToast={handleToast}
    />
  )
}
