/**
 * Renderer bridge for the LAN link pairing server (device discovery, 4-digit code pairing,
 * paired-device management). All desktop-side calls go through window.mojiNative.link.
 */
import { useCallback, useEffect, useState } from 'react'
import { native } from './native'
import type {
  LinkPairingStartResult,
  LinkServerStatus,
} from '../../shared/link'

export type { LinkPairingStartResult, LinkServerStatus }

const DEFAULT_STATUS: LinkServerStatus = {
  running: false,
  port: 51910,
  ips: ['127.0.0.1'],
  primaryIp: '127.0.0.1',
  serverId: '',
  serverName: 'Unyra',
  version: '',
  protocol: 'unyra-link/1',
  devices: [],
  pairedDevices: [],
  pairing: null,
}

export async function getLinkStatus(): Promise<LinkServerStatus | null> {
  const bridge = native().link
  if (!bridge) return null
  return await bridge.getStatus()
}

export async function searchLinkDevices(): Promise<LinkServerStatus | null> {
  const bridge = native().link
  if (!bridge) return null
  return await bridge.searchDevices()
}

export async function startLinkPairing(deviceId: string): Promise<LinkPairingStartResult> {
  const bridge = native().link
  if (!bridge) return { ok: false, error: 'LAN pairing service is not supported in this environment' }
  return await bridge.startPairing(deviceId)
}

export async function cancelLinkPairing(sessionId?: string): Promise<boolean> {
  const bridge = native().link
  if (!bridge) return false
  return await bridge.cancelPairing(sessionId)
}

export async function unpairLinkDevice(deviceId: string): Promise<boolean> {
  const bridge = native().link
  if (!bridge) return false
  return await bridge.unpairDevice(deviceId)
}

export function useLinkServer() {
  const [status, setStatus] = useState<LinkServerStatus>(DEFAULT_STATUS)
  const [searching, setSearching] = useState(false)
  const [pairingBusy, setPairingBusy] = useState(false)

  useEffect(() => {
    const bridge = native().link
    if (!bridge) return
    let alive = true
    void bridge.getStatus().then((s) => {
      if (alive && s) setStatus(s)
    })
    const unsubscribe = bridge.onStatusChange((next) => {
      setStatus(next)
    })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [])

  const search = useCallback(async () => {
    setSearching(true)
    try {
      const next = await searchLinkDevices()
      if (next) setStatus(next)
      return next
    } finally {
      setSearching(false)
    }
  }, [])

  const startPairing = useCallback(async (deviceId: string) => {
    setPairingBusy(true)
    try {
      const res = await startLinkPairing(deviceId)
      if (res.session) {
        setStatus((prev) => ({ ...prev, pairing: res.session ?? prev.pairing }))
      }
      return res
    } finally {
      setPairingBusy(false)
    }
  }, [])

  const cancelPairing = useCallback(async (sessionId?: string) => {
    await cancelLinkPairing(sessionId)
    setStatus((prev) => ({ ...prev, pairing: null }))
  }, [])

  const unpair = useCallback(async (deviceId: string) => {
    await unpairLinkDevice(deviceId)
  }, [])

  return {
    status,
    searching,
    pairingBusy,
    search,
    startPairing,
    cancelPairing,
    unpair,
  }
}