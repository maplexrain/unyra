import type { RpcTransport } from '../rpc'

/** Shared helpers passed to each NativeBridge builder module. */
export interface BridgeOps {
  transport: RpcTransport
  isWeb: boolean
  call<T>(method: string, ...params: unknown[]): Promise<T>
  send(method: string, ...params: unknown[]): void
  on<A extends unknown[]>(event: string, cb: (...args: A) => void): () => void
  webNoticeImageCache: Map<string, string>
}

export function createBridgeOps(transport: RpcTransport): BridgeOps {
  return {
    transport,
    isWeb: transport.kind === 'http',
    call: <T>(method: string, ...params: unknown[]) => transport.invoke<T>(method, ...params),
    send: (method: string, ...params: unknown[]) => transport.send(method, ...params),
    on: <A extends unknown[]>(event: string, cb: (...args: A) => void) =>
      transport.subscribe(event, (...args) => cb(...(args as A))),
    webNoticeImageCache: new Map<string, string>(),
  }
}

/** Uint8Array → standard base64 (works in both Chromium renderer and preload). */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, i + chunk)
    let part = ''
    for (let j = 0; j < slice.length; j++) part += String.fromCharCode(slice[j])
    binary += part
  }
  return btoa(binary)
}

/** Trigger a browser download (WebUI fallback for native save dialogs). */
export function browserDownload(filename: string, blob: Blob, path = filename): { ok: true; path: string } | { ok: false; error: string } {
  try {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
    return { ok: true, path }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
}