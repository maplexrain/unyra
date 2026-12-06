/**
 * 应用图标（窗口 / 任务栏 / Alt-Tab / 托盘）的运行时换色：把设计源 logo.svg 的默认印章红
 * 换成当前主题的强调色，画成位图交给主进程 `setAppIcon`。
 *
 * 任务栏 / 托盘那一版要在标志下面垫一层圆角底板（深色任务栏上透明底容易糊成一块），
 * 底板色跟当前主题纸色走；几何与 scripts/make-icons.cjs 生成的 logo-badge.png 一致，
 * 启动静态图与换色后的运行时图不会跳。macOS 的菜单栏托盘是 template image、dock 也
 * 保持品牌原图，故不垫底板。
 *
 * 为什么绕这一圈：主进程没有 DOM，nativeImage 也解不了 SVG，而壳上的图标要跟着主题走。
 * 分工是——SVG 原文由主进程从 dist（开发时 public）读回来，**把 #A23A24 替换成强调色**，
 * 在这里画进 canvas 导出 PNG data URL 交回去（data: URL 不污染画布，toDataURL 不会被拒）。
 * 设计源仍只有 public/logo.svg 一份（npm run icons 也从它生成品牌图、底板托盘图与安装包图标）。
 *
 * 换一处就够：标志里所有渐变都以 currentColor 为墨、靠 color-mix 调深浅，而 currentColor
 * 来自根节点那一处 `color="#A23A24"`——字符串替换命中它，整枚（含四个渐变）就一起换色了。
 * 所以设计源里那个默认值必须逐字写成 #A23A24，改成别的等于把这条链路掐断。
 *
 * 尽力而为：任何一步失败（SVG 读不到、画布不可用、主进程不可用）都静默放弃，
 * 任务栏停留在启动时那张 `logo-badge.png`（印章红 + 默认纸色底板）——图标颜色是锦上添花，
 * 不值得为它打断任何人。同一强调色的结果按 color 缓存，主题来回切换不重画。
 */
import { isElectron, native } from './native'

let logoSource: Promise<string> | null = null
const tinted = new Map<string, Promise<string>>()

/** 当前主题画好的正常托盘图标；未读红点版在它上面叠加，主题换了也能重画 */
let normalIconDataUrl: string | null = null
let trayUnread: TrayUnreadState | null = null

export interface TrayUnreadState {
  count: number
  entries: Array<{ name: string; count: number }>
}

/**
 * 染色画布的边长。
 *
 * 64 而不是 256：这张图只喂给任务栏（16/32px）与托盘（16px，见主进程的 resize），
 * 多出来的像素一个都用不上。导出 PNG 的代价随面积走，256² 是 64² 的 16 倍——
 * 而这一段是**启动路径**上的同步工作（画在渲染层、经主进程 setIcon），
 * 实测从 256 降到 64 后这一步从 ~76 ms 掉到 ~10 ms。
 */
const ICON_PX = 64

/** 与 scripts/make-icons.cjs 的 logo-badge.png 同一口径：圆角 18%，标志铺满后按墨迹居中。 */
const PLATE_RADIUS = Math.round(ICON_PX * 0.18)
const LOGO_SCALE = 1
/** 启动时静态 badge 的底板色：默认浅色主题的纸色，运行时再按当前主题覆盖。 */
const DEFAULT_PLATE = '#f5f2eb'

function tintedIcon(color: string, plate: string): Promise<string> {
  const cacheKey = color + '|' + plate
  const hit = tinted.get(cacheKey)
  if (hit) return hit
  const job = (async () => {
    const raw = (logoSource ??= native().window.logoSource())
    const source = (await raw).replace(/#A23A24/gi, color)
    const image = new Image()
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(source)
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = ICON_PX
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas 不可用')
    /*
     * 任务栏 / 托盘要带圆角底板：底板色跟当前主题的纸色走（不是固定白），
     * 深色主题下才不会在任务栏里闪一块白。标志按画布铺满后，再按**可见墨迹**
     * 的包围盒居中——SVG 画布本身在竖直方向留白不对称，直接画会偏下。
     *
     * macOS 不走底板：状态栏的托盘图是 template image，底板会变成不随系统
     * 明暗反色的色块；dock 也保持品牌原图（主进程 applyIcon 在 darwin 只碰 dock）。
     */
    if (native().platform !== 'darwin') {
      ctx.beginPath()
      ctx.roundRect(0, 0, ICON_PX, ICON_PX, PLATE_RADIUS)
      ctx.fillStyle = plate
      ctx.fill()
      const side = ICON_PX * LOGO_SCALE
      const off = (ICON_PX - side) / 2
      // 先画到临时画布量 alpha，再按墨迹包围盒把整块（含透明边）平移居中
      const art = document.createElement('canvas')
      art.width = art.height = ICON_PX
      const actx = art.getContext('2d')
      if (actx) {
        actx.drawImage(image, off, off, side, side)
        try {
          const px = actx.getImageData(0, 0, ICON_PX, ICON_PX).data
          let minX = ICON_PX, minY = ICON_PX, maxX = -1, maxY = -1
          for (let y = 0; y < ICON_PX; y++) {
            for (let x = 0; x < ICON_PX; x++) {
              if (px[(y * ICON_PX + x) * 4 + 3] > 8) {
                if (x < minX) minX = x
                if (x > maxX) maxX = x
                if (y < minY) minY = y
                if (y > maxY) maxY = y
              }
            }
          }
          if (maxX >= 0) {
            const dx = Math.round((ICON_PX - (maxX - minX + 1)) / 2 - minX)
            const dy = Math.round((ICON_PX - (maxY - minY + 1)) / 2 - minY)
            ctx.drawImage(art, dx, dy)
          } else {
            ctx.drawImage(image, off, off, side, side)
          }
        } catch {
          // 读不了像素（极少见）就退回原始位置，底板至少还在
          ctx.drawImage(image, off, off, side, side)
        }
      } else {
        ctx.drawImage(image, off, off, side, side)
      }
    } else {
      /*
       * 目标矩形必须给全。设计源是**正方形**画布（512×512），只写 (0, 0) 时浏览器按
       * **固有尺寸**往画布上画，64×64 的画布只留下左上角那一块——托盘上于是顶着
       * 一小片残图（任务栏同理）。给全四个参数就与 SVG 自己多大无关了：画布多大
       * 就铺多大，以后改 ICON_PX 也不会再错。
       */
      ctx.drawImage(image, 0, 0, ICON_PX, ICON_PX)
    }
    return canvas.toDataURL('image/png')
  })()
  // 失败的染色不缓存：可能是启动太早（SVG 还读不到），下次再试
  job.catch(() => tinted.delete(cacheKey))
  tinted.set(cacheKey, job)
  return job
}

/** 在已画好的托盘图上叠一颗红点；失败就退回原图（宁可不显示红点，不能丢图标） */
async function withUnreadDot(dataUrl: string): Promise<string> {
  try {
    const image = new Image()
    image.src = dataUrl
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = ICON_PX
    const ctx = canvas.getContext('2d')
    if (!ctx) return dataUrl
    ctx.drawImage(image, 0, 0, ICON_PX, ICON_PX)
    // 右上角、白描边红点：16px 托盘上大约 4px 的点，仍能看出是「有消息」
    const cx = ICON_PX - 13
    const cy = 13
    const r = 9
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fillStyle = '#e5484d'
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = '#ffffff'
    ctx.stroke()
    return canvas.toDataURL('image/png')
  } catch {
    return dataUrl
  }
}

async function applyTrayUnread(state: TrayUnreadState | null): Promise<void> {
  if (!normalIconDataUrl) return
  // macOS 状态栏托盘是 template image，彩色红点会被系统单色化；保持原图，不叠点。
  if (native().platform === 'darwin') return
  if (!state || state.count <= 0) {
    await native().window.setTrayUnread({ icon: normalIconDataUrl, count: 0, entries: [] })
    return
  }
  await native().window.setTrayUnread({
    icon: await withUnreadDot(normalIconDataUrl),
    count: state.count,
    entries: state.entries,
  })
}

/**
 * 托盘未读标记：只有存在未读时才画红点，清空后回到普通托盘图。
 * 状态留在模块里，主题换色时 syncAppIcon 会按新图重画红点，不会把未读标记冲掉。
 */
export async function syncTrayUnread(state: TrayUnreadState | null): Promise<void> {
  trayUnread = state && state.count > 0 ? state : null
  if (!isElectron() || native().platform === 'darwin') return
  try {
    await applyTrayUnread(trayUnread)
  } catch {
    // 尽力而为
  }
}

/** 把当前强调色与主题纸色应用到窗口与托盘图标；非 Electron 环境（单测等）直接跳过 */
export async function syncAppIcon(color: string, plate = DEFAULT_PLATE): Promise<void> {
  if (!isElectron()) return
  try {
    const dataUrl = await tintedIcon(color, plate)
    normalIconDataUrl = dataUrl
    await native().window.setAppIcon(dataUrl)
    if (trayUnread) await applyTrayUnread(trayUnread)
  } catch {
    // 尽力而为（见上）
  }
}
