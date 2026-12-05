/**
 * 内置浏览器的会话与守门（网页页签，渲染层见 src/components/learn/web）。
 *
 * 网页页签用的是 <webview>：guest 是独立进程、默认全沙箱（无 node、无预载脚本），
 * 这里管它周围的三件事——
 * 1. 会话：内置浏览器用 `persist:web`；agent 浏览器页签用 `persist:agent-{agentId}`，
 *    每只 agent 一份，互不串登录态（见 shared/agentWebScope）。
 *    UA 一律伪装成正常 Chrome（Electron 默认 UA 里的 Electron/… 会被 Google 登录这类站点直接拒掉）。
 * 2. 权限：定位、通知、摄像头一概拒绝；只放行剪贴板写入（网页的「复制」按钮）与网页全屏。
 * 3. 出口：guest 的 window.open / target=_blank / 中键新开，一律拦下来开成应用里的
 *    新 web 页签（渲染层 openWebTab / openAgentWebTab 接住）；mailto 交给系统。应用级快捷键（Ctrl+Q/W/L）
 *    焦点在网页里时 DOM 层收不到，从 before-input-event 拦下来转发给主窗口。
 *
 * 下载不挂 will-download：Electron 默认弹系统「另存为」，够用。
 *
 * 本文件是**门面**：保留全部既有导出与装配入口（setupWebBrowser），机制拆在 ./webSession/ 下——
 * sessionPartition（persist:web 分区常量）/ sessionCdp（CDP 调试通道地基 + 采集环形缓冲）/
 * sessionSnapshot（页面快照与受控 DOM 操作）/ sessionLogs（日志四 api + waitFor/fastTranslate 入口）/
 * sessionTranslate（翻译分发器与极速翻译核心）/ sessionEvents（指针事件桥 / 新窗口 / 右键菜单 / 快捷键）。
 */
import { join } from 'node:path'
import { app, session } from 'electron'
import type { Session } from 'electron'
import { WEB_PARTITION } from './webSession/sessionPartition'
import { isPluginWebPartition } from '../../shared/pluginWebview'
import { isAgentWebPartition } from '../../shared/agentWebScope'
import { startCapture } from './webSession/sessionCdp'
import { registerSnapshotIpc, snapshotRefs } from './webSession/sessionSnapshot'
import { registerLogIpc } from './webSession/sessionLogs'
import { attachGuestEventHandlers, registerGuestInputIpc } from './webSession/sessionEvents'
import { registerCaptureIpc } from './webSession/sessionCapture'

// 既有导出面保持不变：WEB_PARTITION 装配时本文件也要用；翻译两个导出只转发。
export { WEB_PARTITION }
export { getTranslationDispatcher, fastTranslateCore } from './webSession/sessionTranslate'

/** 内置浏览器、插件网页与 agent 浏览器分区共用的「像正常 Chrome」与权限白名单。 */
function applyBrowserProfile(ses: Session): void {
  // 只摘掉 Electron/… 尾巴，版本号用真实 Chromium 的，其余照抄正常 Chrome 的桌面 UA
  ses.setUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' +
      process.versions.chrome +
      ' Safari/537.36',
  )

  const allowed = new Set(['clipboard-sanitized-write', 'fullscreen'])
  ses.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(allowed.has(permission))
  })
  ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission))
}

const pluginSessions = new Set<string>()
const agentSessions = new Set<string>()

/**
 * agent 专属分区第一次挂载时也套同一份 UA / 权限白名单。
 * 分区不同不等于浏览器行为不同——agent 打开的网站也要能登录、复制、全屏；
 * 只是 Cookie / 缓存各用自己的一份。每个 agent id 只装配一次，避免重复权限监听。
 */
function ensureAgentSession(partition: string): void {
  if (agentSessions.has(partition)) return
  agentSessions.add(partition)
  applyBrowserProfile(session.fromPartition(partition))
}

/** 插件分区在第一次挂载时套用同一套 UA / 权限白名单；每个 uuid 只做一次。 */
function ensurePluginSession(partition: string): void {
  if (pluginSessions.has(partition)) return
  applyBrowserProfile(session.fromPartition(partition))
  pluginSessions.add(partition)
}

export function setupWebBrowser(): void {
  const ses = session.fromPartition(WEB_PARTITION)
  registerSnapshotIpc()
  registerGuestInputIpc()
  registerLogIpc()
  registerCaptureIpc()

  applyBrowserProfile(ses)

  app.on('web-contents-created', (_e, contents) => {
    // 宿主（主窗口 / 考试窗口）：webview 挂上来之前收掉一切特权——纵深防御，
    // 就算渲染层被人改了属性，guest 也拿不到 node 与主窗口那份预载脚本
    if (contents.getType() === 'window') {
      contents.on('will-attach-webview', (_e2, webPreferences, params) => {
        // 预载换成我们自己的**最小脚本**（electron/guestPreload：上报指针事件，
        // 外加一个只发动作名的右键菜单回执）。node 照旧关死，contextIsolation 默认开着，
        // 页面世界摸不到预载世界里的 ipcRenderer。
        webPreferences.preload = join(__dirname, 'guestPreload.cjs')
        webPreferences.nodeIntegration = false

        // 插件网页只能落到它自己的 persist:plugin-{uuid}；智能体浏览器页签
        // 只能落到它自己的 persist:agent-{agentId}（作用域按 agent 隔离，见 shared/agentWebScope）；
        // 其余未知分区一律回到内置浏览器分区，避免随手传一个字符串就另开一份无主 session。
        if (isPluginWebPartition(params.partition)) {
          ensurePluginSession(params.partition)
        } else if (isAgentWebPartition(params.partition)) {
          // 每只 agent 一份持久化分区：登录态 / Cookie / 缓存与用户浏览器、别的 agent 都不串
          ensureAgentSession(params.partition)
        } else {
          params.partition = WEB_PARTITION
        }
      })
      return
    }
    if (contents.getType() !== 'webview') return

    // 智能体浏览器会常驻在全局 host 里、Dock 收起时也保持后台运行；
    // 不关掉 Chromium 的后台节流，隐藏后的 waitFor 与页面定时器会被降频。
    contents.setBackgroundThrottling(false)

    // 页签一挂上就开日志采集（Runtime/Log/Network → 环形缓冲），页签销毁时随台账一起清
    startCapture(contents)

    // 页签销毁：ref 台账随手摘掉（台账按 wcId 记，留着也是幽灵键）
    contents.once('destroyed', () => snapshotRefs.delete(contents.id))

    // 新窗口拦截 / 右键菜单 / 快捷键转发：webview 的事件面（sessionEvents）
    attachGuestEventHandlers(contents)
  })
}
