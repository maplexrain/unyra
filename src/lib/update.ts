/**
 * Renderer-side entry for auto-update.
 *
 * This layer **makes no decisions** — whether a check found something, whether the
 * download finished, whether it can be installed, all up to the main process (see
 * electron/update.ts). It does three UI things:
 *
 * 1. Collect the state pushed from the main process into one snapshot for components to
 *    subscribe (the bridge subscribes once, usable in several places);
 * 2. Translate failure reasons into plain language — machine-readable reasons stay
 *    with the main process; whether to say 'check the network' or 'the author hasn't
 *    released yet' depends on what action the UI can offer;
 * 3. Sanitize the release notes (GitHub Release body, **HTML**) into something safe to
 *    stuff into the DOM.
 */

import DOMPurify from 'dompurify'
import { useSyncExternalStore } from 'react'
import { t } from '../i18n'
import { native, type UpdateChannel, type UpdateFail, type UpdateSpeedTestResult, type UpdateState } from './native'

export type { UpdateChannel, UpdateFail, UpdateSpeedTestResult, UpdateState }

/* ---------- Snapshot ---------- */

let snapshot: UpdateState | null = null
const listeners = new Set<() => void>()
let started = false
let mockActive = false

function publish(next: UpdateState): void {
  snapshot = next
  for (const notify of listeners) notify()
}

/** Whether currently in developer simulated-update state */
export function isMockUpdateActive(): boolean {
  return mockActive && snapshot?.phase === 'ready'
}

/**
 * Developer mode: simulate a new-version download-complete push (for testing the
 * top-bar button, tip, and update dialog UI).
 */
export function mockUpdatePush(custom?: Partial<UpdateState>): void {
  mockActive = true
  const mock: UpdateState = {
    phase: 'ready',
    current: snapshot?.current || '1.0.0',
    version: '1.2.0',
    releaseName: '归一 v1.2.0 重大更新',
    notes: `
      <h3>✨ 归一 v1.2.0 正式发布</h3>
      <p>本次版本全面升级了学习节奏系统与 AI 导师交互体验，并优化了多项视觉交互细节：</p>
      <h4>🚀 新增与改进</h4>
      <ul>
        <li><b>思考档位切换组件重构</b>：深度支持轻量思考与多级拆解，切换更平滑直观。</li>
        <li><b>顶栏学习节奏全景升级</b>：专注番茄钟、阅读时长、目标打卡日历与间隔复习卡片化微交互。</li>
        <li><b>浏览器历史记录智能补全</b>：地址栏输入时即时检索历史访问记录，支持键盘上下方向键导航与快捷删除。</li>
        <li><b>资源管理器全新灵动音频可视化</b>：更细腻自然的频段律动波形与流体动画。</li>
      </ul>
      <h4>🐞 问题修复与体验优化</h4>
      <ul>
        <li>修复「设置 - 更新」中自动更新开关圆球滑块溢出偏移的问题。</li>
        <li>修复内置浏览器中视频元素全屏还原后高度异常坍塌至 150px 的 Bug。</li>
        <li>大幅优化多页签切换时的渲染性能与本地缓存响应速度。</li>
      </ul>
    `,
    fileName: 'moji-notes-v1.2.0-setup.exe',
    size: 89_420_000,
    releaseUrl: 'https://github.com/maplexrain/unyra/releases',
    checkedAt: Date.now(),
    ...custom,
  }
  publish(mock)
}

/**
 * Clear the developer simulated-update state and reset to idle.
 */
export function clearMockUpdate(): void {
  mockActive = false
  const idle: UpdateState = {
    phase: 'idle',
    current: snapshot?.current || '1.0.0',
    checkedAt: Date.now(),
  }
  publish(idle)
}

/**
 * The bridge subscribes once.
 *
 * Both the top-bar entry and the confirmation dialog read this state; subscribing
 * separately would leave the main process with a pile of listeners (and they'd drift
 * out of sync sooner or later). Here it's collected into one module-level snapshot,
 * which components subscribe to via useSyncExternalStore — same scheme as
 * lib/closeBehavior and lib/staticView.
 */
function ensureStarted(): void {
  if (started) return
  started = true
  try {
    const bridge = native()
    void bridge.update
      .state()
      .then(publish)
      .catch((err: unknown) => console.warn('[update] 读取更新状态失败：', err))
    bridge.update.onState(publish)
  } catch (err) {
    // Not inside Electron (e.g. opening dist/index.html directly in a browser): there's no such thing as an update
    console.warn('[update] 没有原生桥，自动更新不可用：', err)
  }
}

function subscribe(notify: () => void): () => void {
  ensureStarted()
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}

const getSnapshot = (): UpdateState | null => snapshot

/** Current update state; null = not yet received from the main process (first frame) */
export function useUpdateState(): UpdateState | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/* ---------- Actions ---------- */

/** Check manually once. If an update is already downloading, the main process returns as-is; no duplicate download */
export async function checkForUpdates(): Promise<UpdateState | null> {
  try {
    const next = await native().update.check()
    publish(next)
    return next
  } catch (err) {
    console.warn('[update] 检查更新失败：', err)
    return null
  }
}

/**
 * Download the new version that was found.
 *
 * Only useful after turning off 'automatic check for updates': then a found new version
 * stops at 'downloadable' and the user clicks to download. With auto-update on it's
 * already downloading or done, so the call has no effect.
 */
export async function downloadUpdate(): Promise<UpdateState | null> {
  try {
    const next = await native().update.download()
    publish(next)
    return next
  } catch (err) {
    console.warn('[update] 下载更新失败：', err)
    return null
  }
}

/* ---------- Auto-update toggle (global setting, follows the machine) ---------- */

/**
 * Read 'automatic check for updates' once. **No local cache**: this toggle is used by
 * only one UI place, and the main process actually acts on it (startup check and
 * polling both live there); caching a copy only adds one more place that may drift
 * from the main process.
 */
export async function loadAutoUpdate(): Promise<boolean> {
  try {
    return await native().update.getAuto()
  } catch (err) {
    console.warn('[update] 读取自动更新开关失败：', err)
    return true
  }
}

/** Change the toggle; the value returned after the main process persists wins */
export async function setAutoUpdate(value: boolean): Promise<boolean> {
  try {
    return await native().update.setAuto(value)
  } catch (err) {
    console.warn('[update] 保存自动更新开关失败：', err)
    return value
  }
}

/* ---------- Update channel (stable / prerelease, global setting, follows the machine) ---------- */

/**
 * Read the 'update channel' once. Same scheme as the auto-update toggle: **no local
 * cache** — the main process actually acts on it (which channel to take, whether to
 * allow download); caching a copy only adds one more place that may drift from the
 * main process.
 */
export async function loadChannel(): Promise<UpdateChannel> {
  try {
    return await native().update.getChannel()
  } catch (err) {
    console.warn('[update] 读取更新策略失败：', err)
    return 'stable'
  }
}

/**
 * Switch update channel; the value returned after the main process persists wins.
 * What the main process does along the way (clear old state, re-evaluate once under
 * the new channel) is in electron/update.ts.
 */
export async function setChannel(value: UpdateChannel): Promise<UpdateChannel> {
  try {
    return await native().update.setChannel(value)
  } catch (err) {
    console.warn('[update] 保存更新策略失败：', err)
    return value
  }
}

/* ---------- Network speed test (download / upload) ---------- */

/** Run the on-demand download + upload speed test in the main process (respects system proxy). */
export async function testNetworkSpeed(): Promise<UpdateSpeedTestResult> {
  try {
    return await native().update.speedTest()
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

/** Format bytes-per-second as a human-friendly bandwidth (Mbps / Kbps). */
export function formatBandwidth(bytesPerSecond?: number): string {
  if (
    typeof bytesPerSecond !== 'number' ||
    !Number.isFinite(bytesPerSecond) ||
    bytesPerSecond <= 0
  ) {
    return '—'
  }
  const bits = bytesPerSecond * 8
  if (bits >= 1_000_000) {
    const mbps = bits / 1_000_000
    return `${mbps >= 100 ? Math.round(mbps) : mbps.toFixed(1)} Mbps`
  }
  return `${Math.max(1, Math.round(bits / 1000))} Kbps`
}

/**
 * Whether this version is a prerelease. **Display only** — the main process decides
 * which channel version to accept and whether to allow download (see channelAllowsVersion
 * in electron/update-core.ts). The criterion is same-source as the release side: a
 * `-` in the version number means prerelease (vX.Y.Z-beta.N).
 */
export function isPrereleaseVersion(version?: string): boolean {
  return !!version && version.includes('-')
}

/** Update now: the main process closes the app, installs silently, and relaunches when done; after returning, the UI is usually gone */
export async function installUpdate(): Promise<{ ok: boolean }> {
  try {
    return await native().update.install()
  } catch (err) {
    console.warn('[update] 安装更新失败：', err)
    return { ok: false }
  }
}

/** Open this update's release page in the system browser */
export async function openReleasePage(): Promise<boolean> {
  try {
    return await native().update.openRelease()
  } catch (err) {
    console.warn('[update] 打开发布页失败：', err)
    return false
  }
}

/* ---------- Copy ---------- */

/**
 * Update failure → one sentence for the user.
 *
 * These reasons correspond to **very different next actions**. 'Can't reach GitHub'
 * sends the user to check the network; 'no stable release in the repo yet' is the
 * author's side; 'checksum mismatch' must be taken seriously (the download was
 * tampered with, or the two files were out of sync at release). Calling it all 'update
 * failed' leaves the user asking, and the seller guessing.
 */
/*
 * Failure reason → plain language. Static branch keys are already registered in the
 * shell slice, and display sites (update panel and dialog) wrap t(); the http branch is
 * a dynamic 'prefix + detail' join the display side can't wrap, so it's parameterized
 * here and registered in the lib slice.
 */
export function updateFailText(reason: UpdateFail | undefined, detail?: string): string {
  switch (reason) {
    case 'network':
      return t('连不上 GitHub。检查一下网络（这个功能要看能不能访问 github.com），下次启动会自动再试。')
    case 'no-release':
      return t('发布仓库里还没有可用的正式版本。如果你是从作者那里拿到的安装包，这属于正常情况；不是的话请联系作者。')
    case 'not-found':
      return t('找到了新版本，但发布里缺少更新所需的文件（多半是上传时漏了 latest.yml）。请联系作者重新发布。')
    case 'checksum':
      return t('下载回来的安装包和发布时登记的校验值对不上，已丢弃，不会安装。可能只是下载坏了，下次启动会自动再试。')
    case 'download':
      return t('下载或写入磁盘时失败了（磁盘空间、杀毒软件拦截都有可能）。当前版本不受影响，下次启动会自动再试。')
    case 'install':
      return t('安装程序没能拉起来。当前版本仍然可以用；可以自己下载新版本手动安装。')
    case 'http':
      return detail
        ? t('下载服务器返回了错误：{0}。下次启动会自动再试。', detail)
        : t('下载服务器返回了错误。下次启动会自动再试。')
    default:
      return t('这次检查更新没有成功。不影响当前版本的使用，下次启动会自动再试。')
  }
}

/**
 * Bytes → plain language. Uses **decimal** units (1 MB = 1000 KB): that's the scheme
 * GitHub shows on the release page, so the two numbers match and the user won't think
 * the wrong package was downloaded.
 */
export function formatBytes(n?: number): string {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return '—'
  if (n < 1000) return n + ' B'
  if (n < 1e6) return (n / 1000).toFixed(0) + ' KB'
  if (n < 1e9) return (n / 1e6).toFixed(1) + ' MB'
  return (n / 1e9).toFixed(2) + ' GB'
}

/** Download speed: same scheme as formatBytes, suffixed with /sec */
export function formatSpeed(n?: number): string {
  const text = formatBytes(n)
  return text === '—' ? text : text + '/s'
}

/** The small line shown in the About page and dialog: how long ago the check ran (key already registered in the shell slice) */
export function updateCheckedText(checkedAt?: number): string {
  if (!checkedAt) return t('还没有检查过')
  const diff = Date.now() - checkedAt
  if (diff < 60_000) return t('刚刚检查过')
  const min = Math.floor(diff / 60_000)
  if (min < 60) return t('{0} 分钟前检查过', min)
  const hour = Math.floor(min / 60)
  if (hour < 24) return t('{0} 小时前检查过', hour)
  return t('{0} 天前检查过', Math.floor(hour / 24))
}

/* ---------- Release notes ---------- */

/**
 * Allowlist for release notes: keep only the few things that really appear in the
 * GitHub Release body.
 *
 * Why such a narrow table (instead of reusing the document's loose config): this HTML
 * comes back from the web, yet it's pasted into the app's own UI. The document config
 * allows style/svg because 'Agent-written content is trusted' — that content goes into
 * the user's own notes. Release notes have no such premise.
 */
const NOTES_TAGS = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'br', 'hr',
  'ul', 'ol', 'li',
  'strong', 'b', 'em', 'i', 'del', 's',
  'code', 'pre', 'blockquote',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'a', 'img',
]
/** href/title for links, src/alt for screenshots (release notes often carry comparison images). target/rel are deliberately **not** allowed */
const NOTES_ATTR = ['href', 'title', 'src', 'alt']

/**
 * Sanitized release notes; null when there's no content (the UI then leaves that area
 * out).
 *
 * Links always get target=_blank: the main process installed a setWindowOpenHandler on
 * the window (see electron/main.ts), so links with this attribute open in the system
 * browser; without it, a click makes the current page jump away — the app UI replaced
 * by a web page.
 */
export function notesHtml(notes?: string): string | null {
  const raw = notes?.trim()
  if (!raw) return null
  const purifier =
    typeof DOMPurify.sanitize === 'function'
      ? DOMPurify
      : typeof DOMPurify === 'function' && typeof window !== 'undefined'
        ? (DOMPurify as unknown as (w: unknown) => { sanitize: (html: string, config: unknown) => string })(window)
        : null

  const clean = purifier
    ? purifier.sanitize(raw, {
        ALLOWED_TAGS: NOTES_TAGS,
        ALLOWED_ATTR: NOTES_ATTR,
        FORBID_TAGS: ['style', 'script', 'iframe', 'form', 'input', 'button'],
      })
    : raw.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')

  if (!clean.trim()) return null
  return clean.replace(/<a\s/gi, '<a target="_blank" rel="noreferrer" ')
}
