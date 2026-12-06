/**
 * 这个文件负责应用图标与应用菜单：窗口与托盘上那枚图标从哪来、运行时画出的结果怎么应用，
 * 以及那份「只为把 Ctrl+W / Ctrl+Q 让出来」的编辑菜单。
 */
import { BrowserWindow, Menu, nativeImage } from 'electron'
import path from 'node:path'
import { t } from '../i18n'
import { isDev } from './startup'

/* 把画好的图标应用出去那件事住在 ./applyIcon：它要碰托盘，而托盘要用本文件的 appIcon()，
   放这儿两边就成环（转出也不行——转出同样是一条 import 边）。用它的 ipc.ts 直接引那一份。 */

/**
 * 应用图标。
 *
 * dev 下渲染层由 Vite 直接服务 public/，生产构建会把 public/ 整份拷进 dist/，
 * 两种运行方式各取一处；图标只有 public/ 下那两份位图，不另存副本——它们都是
 * public/logo.svg 的光栅化结果（npm run icons 生成）：logo.png 是品牌原图，
 * logo-badge.png 是「圆角底板 + 标志」的任务栏 / 托盘版（默认浅色纸色，运行时随主题）。
 * 界面里那枚字标由 src/components/Logo.tsx 内联同一份矢量绘制，所以壳上与窗口里永远是同一枚标志。
 */
function assetPath(name: string): string {
  return path.join(__dirname, '..', isDev ? 'public' : 'dist', name)
}

function bitmap(name: string): Electron.NativeImage {
  const img = nativeImage.createFromPath(assetPath(name))
  // 读不到就给一张空图：窗口图标缺一个不至于让应用起不来
  return img.isEmpty() ? nativeImage.createEmpty() : img
}

/** 品牌原图：favicon、通知、气泡，以及其他不该垫底板的位置。 */
export function appIcon(): Electron.NativeImage {
  return bitmap('logo.png')
}

/**
 * 任务栏 / 托盘图标：带圆角底板的那一版。
 *
 * 只在这两处用：深色任务栏上透明底标志容易糊成一块，底板把轮廓托出来；
 * 界面字标、favicon、通知仍然走 appIcon()。
 *
 * macOS 的托盘是菜单栏 template image（系统按明暗自动反色），底板会变成一块
 * 不随系统走的色块；dock 也按平台惯例保持品牌原图，所以那边退回 appIcon()。
 */
export function appTaskbarIcon(): Electron.NativeImage {
  if (process.platform === 'darwin') return appIcon()
  const badge = bitmap('logo-badge.png')
  return badge.isEmpty() ? appIcon() : badge
}

/** 运行时画图标用的 SVG 原文：与 appIcon 的位图同一目录（开发时 public，打包后 dist） */
export function logoSvgPath(): string {
  return path.join(__dirname, '..', isDev ? 'public' : 'dist', 'logo.svg')
}

/**
 * 应用菜单：**只为一件事存在——把 Ctrl+W / Ctrl+Q 让出来**。
 *
 * 窗口是无边框的（见 createWindow 的 frame: false），菜单栏根本看不见；可是 Electron 在
 * 没有设置菜单时会挂一份默认菜单，而那份默认菜单把 Ctrl+W 绑成「关闭窗口」、Ctrl+Q 绑成
 * 「退出应用」。菜单的加速键在**浏览器进程里先一步**被处理，渲染层连 keydown 都收不到——
 * 不换掉这份菜单，应用里那两个快捷键（关闭当前标签页 / 聚焦导师输入框，见 lib/shortcuts）
 * 就永远轮不上，按下去只会把窗口关掉。
 *
 * 所以这里只保留编辑与视图两组：复制粘贴要能用，F12 / Ctrl+Shift+I 的开发者工具也要在
 * （排查问题时那是唯一的入口）。关窗点右上角那颗、退出走托盘菜单，都不缺。
 *
 * macOS 不动：Cmd+Q 是系统惯例，且那边的编辑菜单还管着 Cmd+C / Cmd+V 能不能用。
 *
 * 重建是安全的（Menu.setApplicationMenu 幂等）：渲染层切换界面语言时经 `ui-locale`
 * 调 rebuildAppMenu()，把菜单文案换到新语言。启动入口仍是 installAppMenu。
 */
export function installAppMenu(): void {
  rebuildAppMenu()
}

export function rebuildAppMenu(): void {
  if (process.platform === 'darwin') return
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: t('编辑'),
        submenu: [
          { role: 'undo', label: t('撤销') },
          { role: 'redo', label: t('重做') },
          { type: 'separator' },
          { role: 'cut', label: t('剪切') },
          { role: 'copy', label: t('复制') },
          { role: 'paste', label: t('粘贴') },
          { role: 'selectAll', label: t('全选') },
        ],
      },
      {
        label: t('视图'),
        submenu: [
          { role: 'reload', label: t('重新加载') },
          { role: 'forceReload', label: t('强制重新加载') },
          { role: 'toggleDevTools', label: t('开发者工具') },
          { type: 'separator' },
          { role: 'resetZoom', label: t('实际大小') },
          /*
           * 放大 / 缩小**不挂原生加速键**：role: zoomIn / zoomOut 自带的 Ctrl+= / Ctrl+-
           * 会在浏览器进程先一步吃掉按键，渲染层收不到，而且改键后的旧组合仍会生效
           * （见 lib/shortcuts 的 source.foldCurrent / unfoldCurrent）。这里改成普通菜单项，
           * 缩放只走菜单点击；键盘上的 Ctrl+- / Ctrl+= 交给渲染层按当前绑定处理。
           */
          {
            label: t('放大'),
            click: (_item, win) => {
              if (win instanceof BrowserWindow) {
                const wc = win.webContents
                wc.setZoomLevel(wc.getZoomLevel() + 0.5)
              }
            },
          },
          {
            label: t('缩小'),
            click: (_item, win) => {
              if (win instanceof BrowserWindow) {
                const wc = win.webContents
                wc.setZoomLevel(wc.getZoomLevel() - 0.5)
              }
            },
          },
          { type: 'separator' },
          {
            /*
             * 全屏**不挂 F11**：那个组合留给渲染层的「纯净阅读模式」（见 lib/shortcuts 的 doc.zen）。
             *
             * 菜单加速键在浏览器进程里先一步被处理，渲染层连 keydown 都收不到——`togglefullscreen`
             * 这个角色自带 F11（Windows/Linux），不摘掉它，F11 永远轮不到阅读模式，按下去只会
             * 把窗口切成全屏。这里改成一个**没有加速键**的普通项：菜单在无边框窗口里本来就看不见，
             * 这一项留着只是让「视图」这一组是完整的；窗口的全屏/最大化仍走右上角那几颗按钮。
             */
            label: t('全屏'),
            click: (_item, win) => {
              if (win) win.setFullScreen(!win.isFullScreen())
            },
          },
        ],
      },
    ]),
  )
}
