/**
 * 网页右键菜单的**宿主侧**：记住这一发右键的现场、把菜单注入 guest 页面、接住点击后的动作。
 *
 * 菜单的几何口径（固定 300px、直角）与脚本在 shared/webMenu——那里是纯函数，测试直接跑；
 * 这里只负责 electron 才有的东西：翻译文案（i18n）、executeJavaScript、以及
 * 复制 / 粘贴 / 检查元素 / 翻译派发这些必须作用于 guest WebContents 的动作。
 *
 * 为什么不弹原生菜单：`Menu.popup` 由系统绘制，宽度与圆角没有可用参数。产品要的是
 * 固定 300px、直角，只能自己画。注入的 HTML 挂在页面自己的层里，压得住网页内容。
 */
import { webContents, type WebContents } from 'electron'
import { mainWindow } from '../mainWindow'
import { t } from '../../i18n'
import { currentThemeIsDark } from '../../storage/settings'
import type { WebTranslatePayload } from '../../../shared/ipc'
import {
  buildGuestMenuNodes,
  buildGuestMenuScript,
  type GuestMenuAction,
  type GuestMenuLabels,
} from '../../../shared/webMenu'
import { yieldDebuggerToDevtools } from './sessionCdp'
import { buildSelectionWatcherScript, type SelectionMenuExtra, type WebAnnotAction, type WebSelectionPayload } from '../../../shared/webMarks'

/** 一次右键的现场：菜单位置、选中文本、编辑能力；「这个 guest 是谁」由 wcId 记 */
export interface GuestMenuContext {
  x: number
  y: number
  selectionText: string
  canCopy: boolean
  canPaste: boolean
  /** 开菜单时就地取的选区（点菜单会清掉选区，所以不能等点击再取） */
  sel?: { text: string; term: string; occurrence: number } | null
}

const contexts = new Map<number, GuestMenuContext>()

const ACTIONS = new Set<string>([
  'copy',
  'paste',
  'reload',
  'inspect',
  'translate:selection:fast',
  'translate:selection:ai',
  'translate:page:fast',
  'translate:page:ai',
  'translate:toggle',
  'translate:clear',
  'selection:mark',
  'selection:note',
  'selection:learn',
  'selection:ask',
  'makeNode',
])

function labels(): GuestMenuLabels {
  return {
    translateSelection: t('翻译选中文本'),
    mark: t('标记'),
    note: t('注解'),
    learn: t('了解'),
    ask: t('询问'),
    fastSelection: t('极速翻译（免费公用）'),
    aiSelection: t('AI 深度翻译'),
    copy: t('复制'),
    paste: t('粘贴'),
    translatePage: t('整页双语翻译'),
    fastPage: t('极速双语翻译（免费公用）'),
    aiPage: t('AI 深度双语翻译'),
    toggleBilingual: t('隐藏 / 显示双语对照'),
    clearPage: t('清除网页译文'),
    reload: t('刷新'),
    makeNode: t('生成节点'),
    inspect: t('检查元素'),
  }
}

/** 记住这一次右键的现场（点菜单项时要用坐标与选中文本） */
export function rememberMenu(wcId: number, ctx: GuestMenuContext): void {
  contexts.set(wcId, ctx)
}

/** 把菜单画进 guest 页面。页面正在跳转 / 崩掉时注入会失败，静默算了（下次右键还有） */
export function openGuestMenu(contents: WebContents, ctx: GuestMenuContext): void {
  rememberMenu(contents.id, ctx)
  const script = buildGuestMenuScript({
    nodes: buildGuestMenuNodes(
      { hasSelection: ctx.selectionText.length > 0, canCopy: ctx.canCopy, canPaste: ctx.canPaste },
      labels(),
    ),
    x: ctx.x,
    y: ctx.y,
    dark: currentThemeIsDark(),
  })
  void contents.executeJavaScript(script, true).catch(() => {})
}

/**
 * 划词菜单：每只 guest 注入一次（dom-ready 之后），之后由页面自己驱动——
 * 选中文字就浮在选区上方，Esc / 点别处 / 滚动收起（见 shared/webMarks 的 watcher 脚本）。
 * 点击回执走同一条 `__unyraMenuPick` 通道，选区信息在页面里缓存成 `window.__unyraPickSel`。
 */
export function injectSelectionWatcher(contents: WebContents): void {
  const l = labels()
  void contents
    .executeJavaScript(
      buildSelectionWatcherScript(
        { understand: l.learn, note: l.note, ask: l.ask, mark: l.mark },
        { dark: currentThemeIsDark(), extra: pluginSelectionItems },
      ),
      true,
    )
    .catch(() => {})
}

/**
 * 插件贡献的划词菜单项：由渲染层推上来（见 sessionEvents 的 web:plugin-selection-items）。
 * 存在主进程，是因为菜单画在 guest 页面里、由这边注入——渲染层改一次，这里重注入一次。
 */
let pluginSelectionItems: SelectionMenuExtra[] = []

export function setPluginSelectionItems(items: SelectionMenuExtra[]): void {
  pluginSelectionItems = items
  // 已经打开的页面：只更新插件那几项（脚本自己早退，不重装监听）
  for (const c of webContents.getAllWebContents()) {
    if (c.getType() !== 'webview' || c.isDestroyed()) continue
    injectSelectionWatcher(c)
  }
}

function translate(contents: WebContents, ctx: GuestMenuContext, mode: 'selection' | 'page', engine: 'fast' | 'ai'): void {
  mainWindow()?.webContents.send('web:translate', {
    wcId: contents.id,
    mode,
    engine,
    ...(mode === 'selection' ? { text: ctx.selectionText, x: ctx.x, y: ctx.y } : {}),
  } satisfies WebTranslatePayload)
}

/**
 * 划词菜单的五项 → 页内标注动作。它们**不走右键菜单**（没有 contexts 现场），
 * 所以单独一条路：动作名仍走白名单，选区从页面缓存的 `window.__unyraPickSel` 读回来，
 * 并且只认 5 秒内的那一发（过期就丢）——页面自己伪造也只能伪造刚刚那一下。
 */
const SELECTION_ACTIONS: Record<string, WebAnnotAction> = {
  'selection:mark': 'mark',
  'selection:note': 'note',
  'selection:learn': 'understand',
  'selection:ask': 'ask',
}

function pickSelection(sender: WebContents, action: string): void {
  void sender
    .executeJavaScript(
      '(window.__unyraPickSel && (Date.now() - (window.__unyraPickSel.at || 0)) < 5000) ? window.__unyraPickSel : null',
      true,
    )
    .then((raw) => {
      const sel = raw as { text?: string; term?: string; occurrence?: number; start?: number; end?: number; body?: string } | null
      if (!sel || typeof sel.text !== 'string') return
      // 一发一用：读走就清掉，同一次选区不能被重复触发
      void sender.executeJavaScript('window.__unyraPickSel = null', true).catch(() => {})
      // 插件项的动作名（plugin:<uuid>:<id>）原样带回去；内置四项换成标注动作
      const resolved = SELECTION_ACTIONS[action] ?? action
      mainWindow()?.webContents.send('web:selection', {
        wcId: sender.id,
        action: resolved,
        text: sel.text,
        term: typeof sel.term === 'string' && sel.term ? sel.term : sel.text,
        occurrence: typeof sel.occurrence === 'number' && sel.occurrence > 0 ? sel.occurrence : 0,
        ...(typeof sel.body === 'string' && sel.body.trim() ? { body: sel.body.trim() } : {}),
        ...(typeof sel.start === 'number' && typeof sel.end === 'number' ? { start: sel.start, end: sel.end } : {}),
      } satisfies WebSelectionPayload)
    })
    .catch(() => {})
}

/**
 * 页面点了菜单项（electron/guestPreload 的 contextBridge 上报）。
 *
 * 右键菜单的动作只认「刚刚在这只 guest 上开过菜单」（contexts 里有现场）；
 * 划词菜单的五项另走 pickSelection（它没有右键现场）。动作名一律走白名单，
 * 且一律作用于**发消息的那个 WebContents**——页面伪造不出对别人生效的动作。
 */
export function handleGuestMenuPick(sender: WebContents, action: unknown): void {
  if (typeof action !== 'string') return
  // 插件贡献的项：动作名是 plugin:<uuid>:<id>，白名单管不到具体插件，只认前缀
  if (action.startsWith('plugin:')) {
    pickSelection(sender, action)
    return
  }
  if (!ACTIONS.has(action)) return
  if (SELECTION_ACTIONS[action]) {
    pickSelection(sender, action)
    return
  }
  const ctx = contexts.get(sender.id)
  if (!ctx) return
  contexts.delete(sender.id)

  switch (action as GuestMenuAction) {
    case 'copy':
      sender.copy()
      return
    case 'paste':
      sender.paste()
      return
    case 'reload':
      sender.reload()
      return
    case 'inspect':
      yieldDebuggerToDevtools(sender)
      if (!sender.isDevToolsOpened()) sender.openDevTools({ mode: 'detach' })
      sender.inspectElement(ctx.x, ctx.y)
      return
    case 'translate:selection:fast':
      translate(sender, ctx, 'selection', 'fast')
      return
    case 'translate:selection:ai':
      translate(sender, ctx, 'selection', 'ai')
      return
    case 'translate:page:fast':
      translate(sender, ctx, 'page', 'fast')
      return
    case 'translate:page:ai':
      translate(sender, ctx, 'page', 'ai')
      return
    case 'translate:toggle':
      mainWindow()?.webContents.send('web:translate', { wcId: sender.id, mode: 'toggle' } satisfies WebTranslatePayload)
      return
    case 'translate:clear':
      mainWindow()?.webContents.send('web:translate', { wcId: sender.id, mode: 'clear' } satisfies WebTranslatePayload)
      return

    case 'makeNode':
      // 落卡是渲染层的活（只有它知道这枚 guest 是哪个页签、属于哪个目标）
      mainWindow()?.webContents.send('web:page-make-node', sender.id)
      return
  }
}
