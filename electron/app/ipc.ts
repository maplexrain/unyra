/**
 * 这个文件负责主进程的通用 IPC：代理白名单、窗口控制、原生打开/保存对话框、截图、开发者工具，
 * 以及导出 PDF 那两条通道。各分模块的 registerXxxIpc 都在这里被接上。
 *
 * 通道名与 preload 暴露的形状是一对（见 electron/preload.ts），改动前先看那边。
 */
import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, nativeImage, Notification, screen, session, shell } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { canOpenExternal } from '../link-core'
import { setLocale, t } from '../i18n'
import { registerPluginIpc } from '../plugins'
import { registerPluginExtrasIpc } from '../pluginExtras'
import { allowedHostList, setAllowedHosts } from '../proxy'
import { closeBehavior, markLocalOwnWrite, registerStorageIpc, setCloseBehavior, setUiLocale, uiLocale } from '../storage'
import { registerUpdateIpc } from '../update'
import { registerCapabilitiesIpc } from '../capabilities'
import { registerExamIpc } from './examWindow'
import { applyAppIcon } from './applyIcon'
import { rebuildAppMenu, logoSvgPath, appIcon } from './icon'
import { showMainWindow, flashMainWindow, mainWindow } from './windows'
import { rebuildTrayMenu, hideToTray, quitApp, showTrayBalloon, clearCloseFallback, setTrayUnread } from './tray'
import { pdfFooter, pdfPageSize, saveFilters } from './exportPdf'
import type { ExportPdfPayload } from './exportPdf'
import { getFocusedAppName } from './focusedApp'
import { copyDataUrlToClipboard } from './clipboardHelper'
import { queryImeViaHelper, setImeViaHelper } from './screenHelperHost'

/* ---------- IPC ---------- */

function focusedWindow(): BrowserWindow | null {
  const win = BrowserWindow.getFocusedWindow()
  if (win && !win.isDestroyed()) return win
  return mainWindow()
}

function targetWindow(event?: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): BrowserWindow | null {
  if (event) {
    const senderWin = BrowserWindow.fromWebContents(event.sender)
    if (senderWin && !senderWin.isDestroyed()) return senderWin
  }
  return focusedWindow()
}

export function registerIpc(): void {
  // 渲染进程同步提供商名单，主进程据此收紧 llm-proxy 白名单
  ipcMain.handle('llm-proxy:setHosts', (_e, hosts: unknown) => {
    if (!Array.isArray(hosts)) return allowedHostList()
    setAllowedHosts(hosts as string[])
    return allowedHostList()
  })
  ipcMain.handle('llm-proxy:getHosts', () => allowedHostList())

  /**
   * 界面语言变化（`ui-locale`，见 preload 的 setUiLocale）。语言状态的拥有者是渲染层，
   * 这里跟着换（setLocale 让主进程侧的 t() 生效，再重建应用菜单与托盘菜单——
   * 两边都是幂等的，重复调用没有代价），并顺手落盘：语言跟机器走（global.yaml），
   * 下次启动渲染层直接来读，不必等这里再推一次。
   */
  ipcMain.on('ui-locale', (_e, l: string) => {
    setLocale(l)
    setUiLocale(l)
    rebuildAppMenu()
    rebuildTrayMenu()
  })
  // 启动时渲染层读一次存档（见 src/lib/uiLocale 的 loadUiLocale）
  ipcMain.handle('ui-locale:get', () => uiLocale())

  /**
   * 输入法自动切换（vim 的普通模式要英文直通，见 src/lib/imeSwitch）：
   * 走常驻的 screenHelper（认**前台窗口**的键盘布局 HKL——就是宿主窗口自己），
   * 读回/切换都只是投递；助手不在场（非 win32、WebUI）时回 null/false。
   */
  ipcMain.handle('ime:get', () => queryImeViaHelper())
  ipcMain.handle('ime:set', (_e, hkl: unknown) =>
    setImeViaHelper(typeof hkl === 'number' && Number.isFinite(hkl) ? hkl : 0),
  )

  // 全局设置与本机文件读写（window.mojiNative.storage）
  registerStorageIpc()
  // 插件目录：列出 / 读源码 / 开关（window.mojiNative.plugins，见 electron/plugins.ts）
  registerPluginIpc()
  // 插件第二批通道：KV 小存储与通用 HTTP（见 electron/pluginExtras.ts）
  registerPluginExtrasIpc()
  // 模型能力（TTS / STT / OCR / Files API，见 electron/capabilities/）：三个能力接入
  // DeepSeek 或用户自架的本地适配器后，网络调用都由主进程发起（渲染层 CSP 够不着外网）
  registerCapabilitiesIpc()

  // 自动更新（window.mojiNative.update）
  registerUpdateIpc()

  // 考试窗口（第二个 BrowserWindow）：开窗、状态推送、事件转发（见「考试窗口」一节）
  registerExamIpc()

  ipcMain.handle('window:isMaximized', (event) => targetWindow(event)?.isMaximized() ?? false)
  ipcMain.on('window:minimize', (event) => targetWindow(event)?.minimize())
  ipcMain.on('window:toggleMaximize', (event) => {
    const win = targetWindow(event)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.on('window:close', (event) => targetWindow(event)?.close())

  /*
   * 守卫分心警告的「闪现置顶」（见 mainWindow.ts 的 flashMainWindow）：
   * 发送型（send）就够——有没有钉上不需要回执，警告该做的事渲染层已经做了。
   */
  ipcMain.on('window:flashTop', () => flashMainWindow())
  ipcMain.handle('window:getFocusedApp', () => getFocusedAppName())

  /**
   * 渲染层明确要求「用系统浏览器打开这个地址」。
   *
   * 与 hardenLinks 那三条是同一件事的两端：那边拦的是**意外**（点了个链接就把界面换掉），
   * 这边给的是**明确的意图**（组件自己知道这个地址该出去），省掉一次「先导航再被拦」。
   * 地址照样要先过 canOpenExternal：渲染层能被开发者工具改，这条边界不能只靠它自觉。
   */
  ipcMain.handle('shell:openExternal', (_e, url: unknown) => {
    if (typeof url !== 'string' || !canOpenExternal(url)) return false
    void shell.openExternal(url)
    return true
  })

  /**
   * 一条系统级通知。守卫 agent 的分心警告与隐私熔断用它：用户分心时多半正在
   * 别的应用里（守卫也正是因此才拍得到分心的画面），应用内的弹窗那时候看不见。
   *
   * Windows 走托盘气泡（showTrayBalloon）：WinRT toast 要 AUMID 注册过才亮，
   * dev 未打包的实例上会被系统静默丢弃；气泡 dev 与打包都亮，点它同样把主窗口
   * 叫到前台。其他平台走 Notification，点了 showMainWindow。
   *
   * 推出去的同时 shell.beep() 发一声系统提示音：toast 默认不出声，而分心场景里
   * 用户盯着的是别的应用，声音才是真正叫得到人的那一半。兜底的 Notification
   * 自己可能带声（macOS/Windows 都有默认音），置 silent 交给 beep 统一发，免得叠两响。
   */
  ipcMain.handle('notify', (_e, payload: unknown) => {
    const p = (payload ?? {}) as { title?: unknown; body?: unknown }
    if (typeof p.title !== 'string' || !p.title.trim()) return { ok: false, error: t('通知标题缺失') }
    const title = p.title
    const body = typeof p.body === 'string' ? p.body : ''
    if (!showTrayBalloon(title, body)) {
      if (!Notification.isSupported()) return { ok: false, error: t('此系统不支持通知') }
      const n = new Notification({ title, body, icon: appIcon(), silent: true })
      n.on('click', () => showMainWindow())
      n.show()
    }
    shell.beep()
    return { ok: true }
  })

  /**
   * 运行时画图标（lib/appIcon）：主进程出 SVG 原文、收渲染层画好的 PNG，
   * 绘制发生在渲染层画布上（主进程没有 DOM，nativeImage 也解不了 SVG）。
   */
  ipcMain.handle('app:logoSource', () => {
    try {
      return fs.readFileSync(logoSvgPath(), 'utf-8')
    } catch {
      return ''
    }
  })
  ipcMain.handle('app:setAppIcon', (_e, dataUrl: unknown) => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png')) return false
    const image = nativeImage.createFromDataURL(dataUrl)
    if (image.isEmpty()) return false
    applyAppIcon(image)
    return true
  })
  /**
   * 托盘未读：图标由渲染层画好（红点、主题底板都在那边），主进程只负责设置与
   * tooltip / 右键菜单。count=0 时走普通图标并清空未读摘要。
   */
  ipcMain.handle('app:setTrayUnread', (_e, payload: unknown) => {
    if (!payload || typeof payload !== 'object') return false
    const record = payload as Record<string, unknown>
    const icon = typeof record.icon === 'string' ? record.icon : ''
    if (!icon.startsWith('data:image/png')) return false
    const image = nativeImage.createFromDataURL(icon)
    if (image.isEmpty()) return false
    const count = typeof record.count === 'number' && Number.isFinite(record.count) ? Math.max(0, Math.floor(record.count)) : 0
    const entries = Array.isArray(record.entries)
      ? record.entries
          .filter((entry): entry is { name: string; count: number } => Boolean(entry) && typeof entry === 'object')
          .map((entry) => ({
            name: typeof (entry as { name?: unknown }).name === 'string' ? (entry as { name: string }).name.trim() : '',
            count:
              typeof (entry as { count?: unknown }).count === 'number'
                ? Math.max(0, Math.floor((entry as { count: number }).count))
                : 0,
          }))
          .filter((entry) => entry.count > 0)
      : []
    setTrayUnread(image, count > 0 ? { count, entries } : null)
    return true
  })

  /**
   * 渲染层对关窗询问的回答。
   * remember（对话框里勾了「不再询问」）为真时，把这次的选择直接存成策略，下次不再问。
   */
  ipcMain.handle('window:closeDecision', (_e, action: unknown, remember: unknown) => {
    clearCloseFallback()
    if (remember === true && (action === 'close' || action === 'tray')) setCloseBehavior(action)
    if (action === 'tray') hideToTray()
    else if (action === 'close') quitApp()
    return { ok: true as const, behavior: closeBehavior() }
  })

  /** 设置面板里的「现在收进托盘」：与关窗策略无关，什么时候都能用 */
  ipcMain.on('window:hideToTray', () => hideToTray())

  /** 提示音（api.tiktok）：Electron 自带的 shell.beep，把用户的注意力请回来 */
  ipcMain.on('window:beep', () => {
    shell.beep()
  })

  /**
   * 文档区截图（api.ui.screenshot）：渲染层给一个相对窗口内容区的矩形，
   * capturePage 按它截（坐标是 DIP，与 getBoundingClientRect 的 CSS 像素同标度）。
   * 不传矩形就截整窗。返回 PNG 的 data URL，转存进资源库由渲染层负责。
   */
  ipcMain.handle('window:capture', async (event, rect: unknown) => {
    const win = targetWindow(event)
      if (!win || win.isDestroyed()) return { ok: false as const, error: t('没有可用的窗口') }
    try {
      const r = (rect ?? {}) as { x?: unknown; y?: unknown; width?: unknown; height?: unknown }
      const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
      const x = num(r.x)
      const y = num(r.y)
      const width = num(r.width)
      const height = num(r.height)
      const image =
        x !== undefined && y !== undefined && width !== undefined && height !== undefined && width > 0 && height > 0
          ? await win.webContents.capturePage({ x, y, width, height })
          : await win.webContents.capturePage()
      if (image.isEmpty()) return { ok: false as const, error: t('截出来是空的') }
      return { ok: true as const, dataUrl: image.toDataURL() }
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : t('截图失败') }
    }
  })

  /**
   * 工具箱：全屏/桌面截图（支持主进程多显示器桌面采集与主窗口兜底）
   */
  ipcMain.handle('tools:capture-screen', async () => {
    try {
      const primaryDisplay = screen.getPrimaryDisplay()
      const { width, height } = primaryDisplay.bounds
      const scaleFactor = primaryDisplay.scaleFactor || 1
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: {
          width: Math.round(width * scaleFactor),
          height: Math.round(height * scaleFactor),
        },
      })
      if (sources && sources.length > 0 && sources[0].thumbnail && !sources[0].thumbnail.isEmpty()) {
        return { ok: true as const, dataUrl: sources[0].thumbnail.toDataURL() }
      }
      const win = focusedWindow()
      if (win && !win.isDestroyed()) {
        const image = await win.webContents.capturePage()
        if (!image.isEmpty()) {
          return { ok: true as const, dataUrl: image.toDataURL() }
        }
      }
      return { ok: false as const, error: t('未能获取屏幕截图画面') }
    } catch (err) {
      try {
        const win = focusedWindow()
        if (win && !win.isDestroyed()) {
          const image = await win.webContents.capturePage()
          if (!image.isEmpty()) {
            return { ok: true as const, dataUrl: image.toDataURL() }
          }
        }
      } catch {}
      return { ok: false as const, error: err instanceof Error ? err.message : t('截图失败') }
    }
  })

  /**
   * 工具箱：将截图图片直接写入系统原生剪贴板
   */
  ipcMain.handle('tools:copy-image', async (_e, dataUrl: string) => {
    return copyDataUrlToClipboard(dataUrl)
  })

  /**
   * 工具箱：保存截图到本地文件系统
   */
  ipcMain.handle('tools:save-image', async (event, payload: { suggestedName?: string; dataUrl: string }) => {
    try {
      const win = targetWindow(event)
      const defPath = path.join(
        app.getPath('pictures') || app.getPath('downloads'),
        payload.suggestedName || `Screenshot_${Date.now()}.png`,
      )
      const res = await dialog.showSaveDialog(win ? win : (undefined as unknown as BrowserWindow), {
        title: t('保存截图'),
        defaultPath: defPath,
        filters: [{ name: 'PNG Image', extensions: ['png'] }],
      })
      if (res.canceled || !res.filePath) return { ok: true as const, canceled: true }
      const base64Data = payload.dataUrl.replace(/^data:image\/\w+;base64,/, '')
      await fsp.writeFile(res.filePath, Buffer.from(base64Data, 'base64'))
      return { ok: true as const, path: res.filePath }
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : t('保存截图失败') }
    }
  })

  /**
   * 工具箱：录屏工具占位
   */
  ipcMain.handle('tools:record-screen', async () => {
    return { ok: false as const, error: t('录屏工具占位中') }
  })

  /**
   * 开发者工具（设置里的「开发者」分页）。
   *
   * 已经开着的话先关再开：独立的 devtools 窗口被别的窗口盖住之后，
   * 单纯 focus() 并不能可靠地把它提到最前；关掉重开则一定是新窗口、一定在最上层。
   * 关闭是异步的，因此要等 devtools-closed 再开——立刻 open 会被忽略。
   */
  ipcMain.on('window:devtools', (event) => {
    const win = targetWindow(event)
    if (!win) return
    const wc = win.webContents
    const open = (): void => {
      if (win.isDestroyed()) return
      wc.openDevTools({ mode: 'detach', activate: true })
    }
    if (wc.isDevToolsOpened()) {
      wc.once('devtools-closed', open)
      wc.closeDevTools()
    } else {
      open()
    }
  })

  // 原生「保存文件」：渲染进程给出建议文件名与内容，落盘路径交给系统对话框
  ipcMain.handle(
    'file:saveText',
    async (
      event,
      payload: { suggestedName?: string; content: string; title?: string; filters?: unknown },
    ) => {
      const win = targetWindow(event)
      const suggestedName = String(payload?.suggestedName ?? 'unyra.json')
      const title = typeof payload?.title === 'string' && payload.title.trim() ? payload.title.trim() : t('导出')
      const { canceled, filePath } = await dialog.showSaveDialog(win ?? undefined!, {
        title,
        defaultPath: suggestedName,
        // 扩展名过滤由调用方给（导出文档要 md / html）；不给就还是 JSON，行为与从前一致
        filters: saveFilters(payload?.filters) ?? [
          { name: 'JSON', extensions: ['json'] },
          { name: t('全部文件'), extensions: ['*'] },
        ],
      })
      if (canceled || !filePath) return { ok: false as const, canceled: true as const }
      try {
        await fsp.writeFile(filePath, String(payload?.content ?? ''), 'utf-8')
        // 另存的目标可能恰好也在监听清单里（覆盖同名文件）：记一笔，watcher 别把它当外部改动
        markLocalOwnWrite(filePath)
        return { ok: true as const, path: filePath }
      } catch (err) {
        return { ok: false as const, error: err instanceof Error ? err.message : t('写入失败') }
      }
    },
  )

  // 原生「保存二进制文件」（如 .unr 目标包）
  ipcMain.handle(
    'file:saveBinary',
    async (
      event,
      payload: { suggestedName?: string; data: Uint8Array | string; title?: string; filters?: unknown },
    ) => {
      const win = targetWindow(event)
      const suggestedName = String(payload?.suggestedName ?? 'goal.unr')
      const title = typeof payload?.title === 'string' && payload.title.trim() ? payload.title.trim() : t('导出目标')
      const { canceled, filePath } = await dialog.showSaveDialog(win ?? undefined!, {
        title,
        defaultPath: suggestedName,
        filters: saveFilters(payload?.filters) ?? [
          { name: 'Unyra Goal Package (*.unr)', extensions: ['unr'] },
          { name: t('全部文件'), extensions: ['*'] },
        ],
      })
      if (canceled || !filePath) return { ok: false as const, canceled: true as const }
      try {
        const buf = typeof payload?.data === 'string' ? Buffer.from(payload.data, 'base64') : Buffer.from(payload?.data)
        await fsp.writeFile(filePath, buf)
        markLocalOwnWrite(filePath)
        return { ok: true as const, path: filePath }
      } catch (err) {
        return { ok: false as const, error: err instanceof Error ? err.message : t('写入失败') }
      }
    },
  )

  /*
   * 导出 PDF：渲染进程给一份自带样式的 HTML，主进程在**隐藏窗口**里排一遍再打印成 PDF。
   *
   * 为什么不用渲染进程的 window.print()：那打的是整个应用界面（侧栏、对话栏、页签都在），
   * 而且要用户选打印机、拿到的是纸不是文件。printToPDF 是「一份 HTML 进、一个 PDF 缓冲区出」，
   * 可控得多，也不打扰用户。
   *
   * 三个细节都是踩出来的：
   * - HTML 先落临时文件再 loadFile：文件小则无所谓，但内嵌了图片的导出件轻松超过
   *   两兆，而 Chromium 对 data: URL 导航就卡在这个数上；
   * - 隐藏窗口用**独立 session**（moji-export，内存态、不落盘）：生产环境的 CSP 注入
   *   只挂在默认 session 上（见 installLocalFileCsp），导出件不必去受应用那份约束；
   * - 窗口不跑脚本（javascript: false）：导出件里本来就没有脚本，少一条通道少一份风险。
   *   注意 did-finish-load 与 printToPDF 与页面脚本无关，关掉它不影响出图。
   */
  ipcMain.handle('file:exportPdf', async (event, payload: ExportPdfPayload) => {
    const html = typeof payload?.html === 'string' ? payload.html : ''
    if (!html) return { ok: false as const, error: t('没有可导出的内容') }
    const win = targetWindow(event)
    const suggestedName = String(payload?.suggestedName ?? 'unyra.pdf')
    const { canceled, filePath } = await dialog.showSaveDialog(win ?? undefined!, {
      title: t('导出 PDF'),
      defaultPath: suggestedName,
      filters: [
        { name: t('PDF 文档'), extensions: ['pdf'] },
        { name: t('全部文件'), extensions: ['*'] },
      ],
    })
    if (canceled || !filePath) return { ok: false as const, canceled: true as const }

    const tmp = path.join(
      app.getPath('temp'),
      'moji-export-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + '.html',
    )
    let sheet: BrowserWindow | null = null
    try {
      await fsp.writeFile(tmp, html, 'utf-8')
      sheet = new BrowserWindow({
        show: false,
        webPreferences: {
          session: session.fromPartition('moji-export'),
          javascript: false,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      })
      await sheet.loadFile(tmp)
      // 图片是 data: URL，会跟着文档一起解析完；这里再等一拍，让字体度量与分页落定
      await new Promise((resolve) => setTimeout(resolve, 120))
      const data = await sheet.webContents.printToPDF({
        printBackground: true,
        pageSize: pdfPageSize(payload?.pageSize),
        landscape: payload?.landscape === true,
        margins: { top: 0.6, bottom: 0.62, left: 0.62, right: 0.62 },
        displayHeaderFooter: payload?.pageNumbers === true,
        headerTemplate: '<div></div>',
        footerTemplate: pdfFooter(),
      })
      await fsp.writeFile(filePath, data)
      return { ok: true as const, path: filePath, bytes: data.length }
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : t('导出 PDF 失败') }
    } finally {
      if (sheet && !sheet.isDestroyed()) sheet.destroy()
      await fsp.unlink(tmp).catch(() => undefined)
    }
  })
}
