/**
 * Main-process side of the mobile-chat bridge.
 *
 * LinkServer runs in the Electron main process, while the Agent runtime lives in the renderer.
 * Each provider request is forwarded to every live browser window as `link:chat-request` (the
 * main window installs the listener via installMobileChatBridge in src/main.tsx); the renderer
 * answers through the `link:chat-response` RPC. Timers ensure a closed / hung window never pins
 * an HTTP request forever.
 */
import crypto from 'node:crypto'
import { BrowserWindow } from 'electron'
import type { LinkChatProvider, LinkChatRequest, LinkChatResponse } from '../../shared/link'
import { t } from '../i18n'

const CHAT_REQUEST_TIMEOUT_MS = 15_000

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

const pending = new Map<string, PendingRequest>()

export const rendererChatProvider: LinkChatProvider = {
  request(method, params) {
    return new Promise<unknown>((resolve, reject) => {
      const id = crypto.randomUUID()
      const windows = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed())
      if (!windows.length) {
        reject(new Error(t('The desktop app window is not open yet')))
        return
      }
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(t('The desktop app did not respond in time; keep it in the foreground and fully loaded')))
      }, CHAT_REQUEST_TIMEOUT_MS)
      pending.set(id, { resolve, reject, timer })
      const request: LinkChatRequest = { id, method, ...(params !== undefined ? { params } : {}) }
      let sent = false
      for (const win of windows) {
        try {
          win.webContents.send('link:chat-request', request)
          sent = true
        } catch {
          // try the next window
        }
      }
      if (!sent) {
        clearTimeout(timer)
        pending.delete(id)
        reject(new Error(t('The desktop app window is not ready yet')))
      }
    })
  },
}

export function resolveLinkChatResponse(res: LinkChatResponse): boolean {
  if (!res || typeof res.id !== 'string') return false
  const entry = pending.get(res.id)
  if (!entry) return false
  clearTimeout(entry.timer)
  pending.delete(res.id)
  if (res.ok) entry.resolve(res.data)
  else entry.reject(new Error(res.error || 'chat_request_failed'))
  return true
}