import { noticeSettings, setNoticeSettings } from '../../electron/storage/settings'
import { fetchPage } from '../../electron/web'
import { getFocusedAppName } from '../../electron/app/focusedApp'
import type { NoticeSettings } from '../../shared/ipc'
import { captureDesktopScreen } from './screenCapture'
import { getServerAllowedHosts, setServerAllowedHosts } from './proxyState'
import { registerServerRpc } from './registry'

export function registerMiscRpc(): void {
  registerServerRpc('web:fetch', (url: unknown) => fetchPage(url))
  registerServerRpc('notice:get', () => noticeSettings())
  registerServerRpc('notice:set', (patch: Partial<NoticeSettings>) => setNoticeSettings(patch))
  registerServerRpc('window:getFocusedApp', () => getFocusedAppName())
  registerServerRpc('tools:capture-screen', () => captureDesktopScreen())
  registerServerRpc('llm-proxy:setHosts', (hosts: string[]) => {
    setServerAllowedHosts(Array.isArray(hosts) ? hosts : [])
    return getServerAllowedHosts()
  })
  registerServerRpc('llm-proxy:getHosts', () => getServerAllowedHosts())
}