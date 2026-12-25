import { useEffect, useState, useCallback } from 'react'
import { native } from './native'
import type {
  LanDeviceInfo,
  LanRequestFileOptions,
  LanRequestFileResult,
  LanServerStatus,
  LanUploadedFile,
} from '../../shared/lan'

export type {
  LanDeviceInfo,
  LanRequestFileOptions,
  LanRequestFileResult,
  LanServerStatus,
  LanUploadedFile,
}

type LanQrModalCallback = (open: boolean) => void
const lanModalListeners = new Set<LanQrModalCallback>()
const lanModalCancelCallbacks = new Set<() => void>()

/**
 * Open the LAN QR-code pairing window.
 * @param onCancel Callback when the user closes the window on their own (no scanned connection)
 */
export function openLanQrModal(onCancel?: () => void): void {
  if (onCancel) lanModalCancelCallbacks.add(onCancel)
  for (const cb of lanModalListeners) {
    try { cb(true) } catch {}
  }
}

/**
 * Close the LAN QR-code pairing window.
 * @param isUserCancel Whether the close was user-initiated; if so and a connection request is pending, it is cancelled
 */
export function closeLanQrModal(isUserCancel = false): void {
  if (isUserCancel) {
    for (const cb of lanModalCancelCallbacks) {
      try { cb() } catch {}
    }
  }
  lanModalCancelCallbacks.clear()
  for (const cb of lanModalListeners) {
    try { cb(false) } catch {}
  }
}

/**
 * Subscribe to the pairing window open/close events (drives the global dialog rendering)
 */
export function subscribeLanQrModal(cb: LanQrModalCallback): () => void {
  lanModalListeners.add(cb)
  return () => {
    lanModalListeners.delete(cb)
  }
}

/**
 * Internal core API: publish a file-fetch intent to the connected LAN mobile device.
 * If no connection exists when called, start the service and open the QR window automatically;
 * once the phone pairs successfully, the QR window closes automatically and the intent continues
 * seamlessly while waiting for the file to come back.
 *
 * @example
 * ```ts
 * const res = await requestDeviceFile({ prompt: 'Photograph the note draft and upload it', accept: 'image/*' })
 * if (res.ok && res.file) {
 *   console.log('File uploaded from phone:', res.file.path)
 * }
 * ```
 */
export async function requestDeviceFile(
  options: LanRequestFileOptions = {},
): Promise<LanRequestFileResult> {
  const bridge = native().lan
  if (!bridge) {
    return { ok: false, error: 'LAN service is not supported in this environment' }
  }

  // 1. Ensure the LAN service has started
  let currentStatus = await bridge.getStatus()
  if (!currentStatus || !currentStatus.running) {
    currentStatus = await bridge.startServer()
  }

  // 2. Check whether any mobile device is online
  const hasConnectedDevice = !!(currentStatus && currentStatus.devices && currentStatus.devices.length > 0)

  if (!hasConnectedDevice) {
    // No connected device: keep the request pending and open the QR window; if the user closes it on their own, cancel the pending request
    openLanQrModal(() => {
      void bridge.cancelRequests?.('User closed the QR pairing window')
    })
  }

  // Whether a device is already connected or the request is kept pending for a new one, submit it uniformly to the server with waitForDevice: true;
  // the server keeps the request when there is no device; after a mobile device pairs by scanning, the server sends the kept request automatically!
  return await bridge.requestDeviceFile({
    ...options,
    waitForDevice: true,
  })
}

export async function startLanServer(port?: number): Promise<LanServerStatus | null> {
  const bridge = native().lan
  if (!bridge) return null
  return await bridge.startServer(port)
}

export async function stopLanServer(): Promise<boolean> {
  const bridge = native().lan
  if (!bridge) return false
  return await bridge.stopServer()
}

export async function getLanStatus(): Promise<LanServerStatus | null> {
  const bridge = native().lan
  if (!bridge) return null
  return await bridge.getStatus()
}

export async function setSelectedLanIp(ip: string): Promise<LanServerStatus | null> {
  const bridge = native().lan
  if (!bridge) return null
  return await bridge.setSelectedIp(ip)
}

export async function getLanQrDataUrl(ip?: string): Promise<string> {
  const bridge = native().lan
  if (!bridge) return ''
  return await bridge.getQrDataUrl(ip)
}

export async function openLanFile(filePath: string): Promise<void> {
  await native().lan?.openFile(filePath)
}

export async function showLanFileInFolder(filePath: string): Promise<void> {
  await native().lan?.showInFolder(filePath)
}

// Registered on the global window, so developers can call and test it anytime from the console or external scripts
if (typeof window !== 'undefined') {
  ;(window as unknown as { requestDeviceFile: typeof requestDeviceFile }).requestDeviceFile = requestDeviceFile
}

const DEFAULT_STATUS: LanServerStatus = {
  running: false,
  port: 51888,
  ipList: ['127.0.0.1'],
  selectedIp: '127.0.0.1',
  qrUrl: '',
  devices: [],
  files: [],
}

/**
 * React Hook: subscribes to the LAN service status, the connected device list, and the uploaded file list
 */
export function useLanServer() {
  const [status, setStatus] = useState<LanServerStatus>(DEFAULT_STATUS)
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(async () => {
    const s = await getLanStatus()
    if (s) {
      setStatus(s)
    }
  }, [])

  useEffect(() => {
    const bridge = native().lan
    if (!bridge) return

    let mounted = true
    void (async () => {
      const s = await getLanStatus()
      if (mounted && s) {
        setStatus(s)
      }
    })()

    const unStatus = bridge.onStatusChange((newStatus) => {
      setStatus(newStatus)
    })

    const unFile = bridge.onFileReceived((file) => {
      setStatus((prev) => ({
        ...prev,
        files: [file, ...prev.files.filter((f) => f.id !== file.id)],
      }))
    })

    const unDev = bridge.onDevicesChange((devices) => {
      setStatus((prev) => ({
        ...prev,
        devices,
      }))
    })

    return () => {
      mounted = false
      unStatus()
      unFile()
      unDev()
    }
  }, [refresh])

  const start = useCallback(async (port?: number) => {
    setLoading(true)
    try {
      const res = await startLanServer(port)
      if (res) setStatus(res)
      return res
    } finally {
      setLoading(false)
    }
  }, [])

  const stop = useCallback(async () => {
    setLoading(true)
    try {
      await stopLanServer()
      await refresh()
    } finally {
      setLoading(false)
    }
  }, [refresh])

  const selectIp = useCallback(async (ip: string) => {
    const res = await setSelectedLanIp(ip)
    if (res) setStatus(res)
  }, [])

  return {
    status,
    loading,
    refresh,
    start,
    stop,
    selectIp,
    requestFile: requestDeviceFile,
  }
}
