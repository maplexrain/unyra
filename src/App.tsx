import { useCallback, useEffect, useRef, useState } from 'react'
import { createDefaultProvider, loadAiSettings, saveAiSettings } from './ai/settings'
import LearnWorkspace from './components/learn/LearnWorkspace'
import Toast, { type ToastData } from './components/Toast'
import CloseDialog from './components/CloseDialog'
import LoginPage from './components/user/LoginPage'
import WindowControls from './components/WindowControls'
import UpdateDialog from './components/update/UpdateDialog'
import NoticeDialog from './components/notice/NoticeDialog'
import LanConnectDialog from './components/lan/LanConnectDialog'
import { subscribeLanQrModal } from './lib/lanSync'
import { bootstrapNotice, startNoticePolling } from './lib/notice'
import { startupMark } from './lib/startupTrace'
import { userRepo } from './user/api'
import { listUsers, removeUser, subscribeUsers, updateUser } from './user/store'
import { resolveAvatarSrc } from './user/avatar'
import { signIn as sessionSignIn, signOut as sessionSignOut, type Session } from './user/session'
import { profileToDto, setMobileProfileHandlers } from './learn/mobileChat/profile'
import { guardRoute, type Route } from './lib/route'
import type { User, UserProfile } from './user/types'
import { enterUserScope, switchRoot, type BootResult } from './lib/boot'
import {
  decideClose,
  loadCloseBehavior,
  onCloseRequested,
  type CloseAction,
} from './lib/closeBehavior'
import { getLocale, setLocaleBridge, t, useLocale } from './i18n'
import GlobalBackground from './components/background/GlobalBackground'
import { isDarkAppearance, useAppearance } from './lib/appearance'
import GlobalVimCommandBar from './components/learn/workspace/GlobalVimCommandBar'
import CalculatorWindow from './components/tools/calculator/CalculatorWindow'
import { setPluginToastHost } from './lib/pluginHost'
import { emitPluginEvent, markPluginAppReady } from './lib/pluginEvents'
import { pluginTheme } from './lib/pluginTheme'
import PluginDialogHost from './components/plugins/PluginDialogHost'

/**
 * Startup result (user list + session) is passed in from main.tsx after disk read:
 * disk is async, and what App receives is already the 'read-finished' state (see lib/boot.ts).
 */
interface Props {
  boot: BootResult
}

export default function App({ boot }: Props) {
  // Sign-in state and session are state (not a constant snapshot at startup): signing in/out both change it.
  const [session, setSession] = useState<Session | null>(boot.session)
  const signedIn = session !== null
  // The route the user currently wants. Which page actually renders is always adjudicated by guardRoute at render time,
  // so even if some place forgets to go through navigate, an unauthenticated user can never land on a protected page.
  const [wanted, setWanted] = useState<Route>('learn')
  const route = guardRoute(signedIn, wanted)
  /**
   * Update confirmation dialog. The state is thin: only whether it's open; everything else (new version
   * available, download finished) follows the update state pushed from the main process (see lib/update)
   * — storing another copy here would drift sooner or later.
   * The dialog renders at this layer rather than in the top bar: the top bar has backdrop-blur, which
   * would capture a fixed-position overlay.
   */
  const [updateOpen, setUpdateOpen] = useState(false)
  /**
   * Notice dialog. Same approach as the update dialog: state holds only the open/closed bit;
   * content and failure reason live in the lib/notice snapshot (see components/notice/NoticeDialog).
   */
  const [noticeOpen, setNoticeOpen] = useState(false)
  /** LAN interlink dialog (phone QR-code direct connection and file sharing) */
  const [lanOpen, setLanOpen] = useState(false)
  const [toast, setToast] = useState<ToastData | null>(null)
  const [users, setUsers] = useState<User[]>(boot.users)
  const [activeUserId, setActiveUserId] = useState<string | null>(boot.session?.userId ?? null)
  const activeUserIdRef = useRef<string | null>(boot.session?.userId ?? null)
  activeUserIdRef.current = activeUserId

  // The user store is also written by non-React paths (agent userInfo.setAvatar / update). Without
  // this subscription those writes persist to disk but leave every avatar/profile in the UI stale
  // until a reload.
  useEffect(() => {
    return subscribeUsers(() => setUsers(listUsers()))
  }, [])
  // Incremented on user switch, used as LearnWorkspace's key to force remount under the new scope
  const [userEpoch, setUserEpoch] = useState(0)
  const toastTimer = useRef<number | null>(null)
  const appearance = useAppearance()
  const isDark = isDarkAppearance(appearance)
  // UI language: subscribed at the root (whole tree re-renders on switch), and the change is pushed to the main process —
  // menus and native dialogs can't speak React's language (see electron/i18n). If the bridge breaks, so be it: best effort.
  useLocale()
  useEffect(() => {
    const native = window as unknown as { unyraNative?: { setUiLocale?: (l: string) => void }; mojiNative?: { setUiLocale?: (l: string) => void } }
    const nativeBridge = native.unyraNative ?? native.mojiNative
    setLocaleBridge((l) => nativeBridge?.setUiLocale?.(l))
    nativeBridge?.setUiLocale?.(getLocale())
    return () => setLocaleBridge(null)
  }, [])

  /**
   * Close confirmation: when the strategy is 'ask', the main process intercepts the close and sends a
   * message over; the dialog pops here (see lib/closeBehavior and attachCloseGuard in electron/main.ts).
   *
   * The subscription hangs on App rather than a page: the login page must be able to close the window too,
   * and both routes need this dialog. The strategy is also read once here, cached in module storage, so
   * the settings panel can show it in sync when opened.
   */
  const [closeAsk, setCloseAsk] = useState(false)
  // Startup mark: App's first commit (the UI skeleton is already in the DOM at this point)
  useEffect(() => startupMark('r:app-commit'), [])

  // Listen for the LAN interlink dialog event (triggered by an API intent or the top bar)
  useEffect(() => {
    return subscribeLanQrModal((open) => {
      setLanOpen(open)
    })
  }, [])

  /**
   * Notice: read the local state at startup, fetch the remote notice once, then decide whether to
   * **auto-show** it; afterwards **poll every 5 minutes** (see startNoticePolling in lib/notice); a
   * notice arriving mid-way lights up the top-bar red dot.
   *
   * All three are handed to lib/notice: the decision lives in one place (shouldAutoShow); here only
   * 'show or not' is handled. The 'force-show once after update' is done by **version comparison** —
   * after installing a new version, the stored version inevitably mismatches, so it forces one show;
   * after showing, the version is caught up, and afterwards it follows the user's settings exactly. The
   * user's choice is **not reset** (that would make the user find their 'never auto-show' quietly
   * changed back).
   *
   * Everything fails silently: failing to fetch the notice (offline, wrong address, bad format) only
   * means no notice this time; it never affects the app's main function, so not even a prompt is given.
   */
  useEffect(() => {
    let alive = true
    void bootstrapNotice()
      .then((r) => {
        if (alive && r.show) setNoticeOpen(true)
      })
      .catch((err: unknown) => console.warn('[notice] Failed to fetch notice at startup:', err))
    // The startup fetch hands over to polling afterwards (the poll itself handles 'only one in flight at a time')
    const stopPolling = startNoticePolling()
    return () => {
      alive = false
      stopPolling()
    }
  }, [])
  useEffect(() => {
    void loadCloseBehavior()
    return onCloseRequested(() => setCloseAsk(true))
  }, [])

  /**
   * Images dropped into the window: the browser's default is 'open this file', replacing the whole UI.
   * Block it globally; the real drop target is handled by the chat input itself (see onDrop in
   * AgentPanel) — an off-target drop just does nothing, rather than turning the app into an image.
   */
  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault()
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => {
      window.removeEventListener('dragover', prevent)
      window.removeEventListener('drop', prevent)
    }
  }, [])

  const handleCloseDecision = useCallback((action: CloseAction, remember: boolean) => {
    setCloseAsk(false)
    void decideClose(action, remember)
  }, [])

  const activeUserRecord = users.find((u) => u.id === activeUserId) ?? users[0] ?? null

  const showToast = useCallback((msg: string, action?: ToastData['action']) => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    setToast({ msg, action, key: Date.now() })
    toastTimer.current = window.setTimeout(() => setToast(null), action ? 5000 : 2400)
  }, [])

  // Plugin ui.toast lands here: the plugin API is constructed at load time, and only the React tree knows
  // where the current Toast instance is. Cleared on unmount so hot reload doesn't still point at the old component.
  useEffect(() => setPluginToastHost(showToast), [showToast])

  // Plugin read-only events: host-ready and theme switch are broadcast from here; plugins can only subscribe.
  useEffect(() => {
    markPluginAppReady()
    return pluginTheme().subscribe(() => emitPluginEvent('theme:change', { mode: pluginTheme().mode }))
  }, [])

  /* ---------- User ---------- */

  const handleCreateUser = useCallback(async (profile?: Partial<UserProfile>, apiKey?: string) => {
    const u = await userRepo().create(profile)
    // Switch scope to the new user before touching any config: whose config the AI settings are is decided by the current uid,
    // reversing the order would write the Key filled on the login page into the previous user's setting.yaml.
    await enterUserScope(u.id)
    //
    // The login-page Key is optional: only when filled is a config created under the default provider (official DeepSeek),
    // pre-seeded with deepseek-flash (1M context, vision); leave it empty and nothing is created,
    // the user can later create any provider themselves in settings.
    const key = apiKey?.trim()
    if (key) {
      const cur = loadAiSettings()
      const provider = createDefaultProvider(key)
      saveAiSettings({
        ...cur,
        providers: [...cur.providers, provider],
        global: { ...cur.global, providerId: provider.id, model: provider.models[0]?.id ?? '' },
      })
    }
    const s = await sessionSignIn(u.id)
    setSession(s)
    setUsers((prev) => [...prev, u])
    setActiveUserId(u.id)
    setUserEpoch((n) => n + 1)
    setWanted('learn')
    return u
  }, [])

  const handleUpdateUser = useCallback(async (userId: string, patch: Partial<UserProfile>) => {
    const updated = await updateUser(userId, patch)
    if (updated) setUsers((prev) => prev.map((u) => (u.id === userId ? updated : u)))
    return updated
  }, [])

  const handleDeleteUser = useCallback((userId: string) => {
    const wasActive = userId === activeUserId
    void removeUser(userId).then((next) => {
      if (!next) return
      setUsers(next.users)
      setActiveUserId(next.activeUserId)
      // When deleting the current user, the store has already switched scope to the first remaining user
      if (wasActive) setUserEpoch((n) => n + 1)
    })
  }, [activeUserId])

  /* ---------- Sign in / out ---------- */

  /** Sign in: establish the session, set scope, load that user's data, then remount the study area */
  const handleSignIn = useCallback(async (userId: string) => {
    const s = await sessionSignIn(userId)
    await enterUserScope(s.userId)
    activeUserIdRef.current = s.userId
    setSession(s)
    setActiveUserId(s.userId)
    setUserEpoch((n) => n + 1)
    setWanted('learn')
  }, [])

  /** Sign out: clear session and scope; study data was persisted before the switch (see the flush before enterUserScope) */
  const handleSignOut = useCallback(async () => {
    await sessionSignOut()
    await enterUserScope(null)
    setSession(null)
    setActiveUserId(null)
    // A deliberate sign-out should return to a clean login page, not the look of being blocked by the guard
    setWanted('login')
  }, [])

  /**
   * User data directory changed: the whole dataset is a new one, so the user list and session must be
   * recomputed. The new directory may not have the current user; then it falls back to the login page —
   * that is correct, not an error.
   */
  const handleRootChanged = useCallback(async (dir?: string) => {
    const res = await switchRoot(dir)
    if (!res.ok) return res
    setUsers(res.boot.users)
    setSession(res.boot.session)
    setActiveUserId(res.boot.session?.userId ?? null)
    setUserEpoch((n) => n + 1)
    setWanted(res.boot.session ? 'learn' : 'login')
    return res
  }, [])

  /* ---------- Mobile profile bridge (paired phone reads/edits profiles, switches users) ---------- */

  useEffect(() => {
    const resolveAvatar = async (avatar: string): Promise<string | null> => {
      if (!avatar) return null
      if (/^https?:\/\//i.test(avatar)) return avatar
      return await resolveAvatarSrc(avatar)
    }
    setMobileProfileHandlers({
      list: async () => {
        const profiles = await Promise.all(
          users.map(async (u) => profileToDto(u, await resolveAvatar(u.profile.avatar))),
        )
        return { activeUserId: activeUserIdRef.current, profiles }
      },
      update: async (userId, patch) => {
        const updated = await handleUpdateUser(userId, patch as Partial<UserProfile>)
        if (!updated) throw new Error(t('User not found'))
        const profile = profileToDto(updated, await resolveAvatar(updated.profile.avatar))
        return { profile, activeUserId: activeUserIdRef.current }
      },
      switchUser: async (userId) => {
        if (!users.some((u) => u.id === userId)) throw new Error(t('User not found'))
        await handleSignIn(userId)
        return activeUserIdRef.current
      },
    })
    return () => setMobileProfileHandlers(null)
  }, [users, handleUpdateUser, handleSignIn])

  /* ---------- View ---------- */

  if (route === 'login') {
    return (
      <div className="relative flex h-full flex-col">
        <GlobalBackground customBg={appearance.customBg} isDark={isDark} />
        {/* Frameless window has no system title bar: the close button is pinned to the top-right corner */}
        <div className="app-drag absolute right-0 top-0 z-30 flex items-center pr-1 pt-1">
          <WindowControls onlyClose />
        </div>
        <LoginPage
          users={users}
          onSignIn={handleSignIn}
          onCreate={handleCreateUser}
          // Hint when blocked by the guard (wants a protected page but not signed in)
          hint={!signedIn && wanted !== 'login' ? t('Please sign in first') : undefined}
        />
        {closeAsk && <CloseDialog onDecide={handleCloseDecision} />}
        {/* The notice dialog hangs on the login page too: app-level messages (new release, service changes) are independent of sign-in */}
        {noticeOpen && <NoticeDialog onClose={() => setNoticeOpen(false)} />}
      {lanOpen && <LanConnectDialog open={lanOpen} onClose={() => setLanOpen(false)} onToast={showToast} />}
        <Toast toast={toast} onHide={() => setToast(null)} />
      </div>
    )
  }

  return (
    <>
      <GlobalBackground customBg={appearance.customBg} isDark={isDark} />
      <LearnWorkspace
        // Remount on user switch: study data reloads from local by scope
        key={`user-${userEpoch}`}
        user={activeUserRecord}
        users={users}
        onSelectUser={handleSignIn}
        onCreateUser={handleCreateUser}
        onUpdateUser={handleUpdateUser}
        onDeleteUser={handleDeleteUser}
        onRootChanged={handleRootChanged}
        onSignOut={handleSignOut}
        onToast={showToast}
        onOpenUpdate={() => setUpdateOpen(true)}
        onOpenNotice={() => setNoticeOpen(true)}
        onOpenLan={() => setLanOpen(true)}
      />
      {/* Agent message pushes go through OS notifications (see useAgentUnreadEffects); no in-app top toast */}
      {updateOpen && <UpdateDialog onClose={() => setUpdateOpen(false)} />}
      {noticeOpen && <NoticeDialog onClose={() => setNoticeOpen(false)} />}
      {lanOpen && <LanConnectDialog open={lanOpen} onClose={() => setLanOpen(false)} onToast={showToast} />}
      {closeAsk && <CloseDialog onDecide={handleCloseDecision} />}
      <Toast toast={toast} onHide={() => setToast(null)} />
      {/* Host for plugin ui.confirm / ui.prompt; queue serialized so plugins don't cover each other's dialogs */}
      <PluginDialogHost />
      {/* Global Vim colon command line (Shift+:) */}
      <GlobalVimCommandBar />
      {/* Standalone draggable multi-function calculator floating window */}
      <CalculatorWindow />
    </>
  )
}
