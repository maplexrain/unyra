/*
 * 这个文件负责：工作区的两块「外壳」视图——
 * 顶栏（Topbar）、文档列里的节点提示与空态（NodeHints / EmptyDoc）、
 * 以及还没有任何目标时的初始页（GoalInput）。
 *
 * 它们都是纯展示：数据与回调全部由 props 传入，不读 store 的派生逻辑、也不碰磁盘。
 * 原先它们与工作区本体挤在同一个文件里，搬出来之后「改顶栏一颗按钮」不必再翻三千行正文。
 */

import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, Compass, FilePlus, FolderOpen, Globe, History, Menu, Network, Sparkles, Star } from 'lucide-react'
import type { FavoriteItem, FavoriteRef, KnowledgeNode, LearnStore } from '../../../learn/types'
import { favoriteKey } from '../../../learn/favorites'
import type { RecentOpen } from '../../../learn/recents'
import { useClock } from '../../../lib/clock'
import { isElectron, isMac } from '../../../lib/native'
import { useClampToViewport, useDismissOn } from '../../../lib/useDismiss'
import {
  THEME_LABEL,
  THEME_MODES,
  THEME_SWATCH,
  getAppearance,
  setAppearance,
  useAppearance,
  type ThemeMode,
} from '../../../lib/appearance'
import type { User } from '../../../user/types'
import UserMenu from '../../user/UserMenu'
import SponsorButton from '../../sponsor/SponsorButton'
import UpdateButton from '../../update/UpdateButton'
import NoticeButton from '../../notice/NoticeButton'
import LanButton from '../../lan/LanButton'
import WindowControls from '../../WindowControls'
import Logo from '../../Logo'
import { RecentRow } from '../explorer/sections'
import { DocTypeIcon, WebTabTypeIcon } from '../docTypes'
import { PluginButton } from '../../plugins/PluginButton'
import { t } from '../../../i18n'

export function Topbar({
  user,
  onOpenUser,
  onSignOut,
  onOpenSettings,
  onOpenUsage,
  onOpenUpdate,
  onOpenNotice,
  onOpenLan,
  onOpenPluginPage,
  onToast: _onToast,
  schedule: _schedule,
  tools,
  scheduleRinging,
  onToggleExplorer,
  explorerOpen = false,
  onToggleTopology,
  topologyOpen = false,
  hasNewNodes = false,
  hasActiveGoal,
  onTabsSlot,
}: {
  /** 日程入口（若单独传入） */
  schedule?: ReactNode
  /** 工具入口（截图、录屏等实用工具箱，见 ToolsButton） */
  tools?: ReactNode
  /** 有日程正在响：顶栏整体渐变呼吸（样式见 styles/workspace.css 的 .moji-schedule-glow） */
  scheduleRinging?: boolean
  /** 顶栏资源管理器按钮：开 / 关全局浮动窗（Alt+R 同一个动作，见 lib/shortcuts） */
  onToggleExplorer?: () => void
  /** 资源管理器是否正开着：开时按钮保持按下态，不再只靠 hover 提示 */
  explorerOpen?: boolean
  /** 顶栏拓扑图按钮：开 / 关节点宇宙浮层（与双击 Ctrl 同一个动作） */
  onToggleTopology?: () => void
  /** 拓扑浮层是否正开着：开时按钮保持按下态 */
  topologyOpen?: boolean
  /** 当前目标还有没被选中过的新节点：拓扑图按钮右上角显示 NEW */
  hasNewNodes?: boolean
  /** 当前是否真的有激活目标：没有目标时不显示拓扑图入口 */
  hasActiveGoal?: boolean
  /** 顶栏中段的页签栏挂载点：聚焦格把自己的页签栏 portal 到这里（空白区就是页签栏） */
  onTabsSlot?: (el: HTMLDivElement | null) => void
  user: User | null
  onOpenUser: () => void
  onSignOut: () => void
  onOpenSettings: () => void
  /** 打开用量统计页签（入口在用户菜单，见 UserMenu） */
  onOpenUsage: () => void
  onOpenUpdate: () => void
  /** 打开公告弹窗（弹窗由 App 渲染，理由见 components/notice/NoticeDialog） */
  onOpenNotice: () => void
  /** 打开局域网互联传输弹窗 */
  onOpenLan?: () => void
  /** 顶栏插件列表项：打开插件自己注册的配置页 */
  onOpenPluginPage?: (pluginId: string, pageId?: string) => void
  /** 顶栏那几个「还没做好」的按钮据此说明一句，而不是点了没反应 */
  onToast: (msg: string) => void
}) {
  const appearance = useAppearance()
  /** 主题按钮的右键菜单：完整主题列表弹在这；null = 没弹 */
  const [themeMenu, setThemeMenu] = useState<{ x: number; y: number } | null>(null)

  return (
    <>
      {/*
        这一层必须自带 z-index：backdrop-blur 会让顶栏成为层叠上下文，
      于是里面那个 z-30 的下拉菜单被封在顶栏这一层里，只能按「顶栏的位置」
      参与绘制。而 AI 面板里助手消息那层是 position: relative（z-index auto），
      在 DOM 里排在顶栏之后——同层级里靠后者压前者，菜单就被消息盖住了。
      给顶栏一个正数 z-index，整个顶栏（连同菜单）才真正浮在正文之上。
      取 20 是留出层次：正文浮层（z-30）在它上面，移动端抽屉与其遮罩（z-30/40）、
        各类弹窗（z-50/60）也在它上面。
      */}
      <div
        className={
          'app-drag no-print relative isolate z-20 flex h-10 shrink-0 items-center gap-2 bg-gradient-to-b from-card/90 to-paper/70 px-2.5 ' +
          (isElectron() && isMac() ? 'pl-[76px]' : '')
        }
      >
      {/*
        日程到点的呼吸层：铺在顶栏背景之上、所有按钮之下。负 z-index 的子孙只压在
        父级背景与边框之上——前提是**父级自己成层叠上下文**（isolate 就是为了这个：
        顶栏虽然有 backdrop-blur，但那是一条容易被后来改样式时弄丢的隐含依赖）。
        pointer-events-none 保证它不吃任何点击——它是光，不是控件。
      */}
      {scheduleRinging && <div aria-hidden="true" className="moji-schedule-glow pointer-events-none absolute inset-0 -z-10" />}
      {/* 三大块：左侧 300px 身份区（logo 与按钮组各靠一端）/ 中段按内容宽度的页签 / 右侧按内容收缩 */}
      <div className="flex w-[300px] shrink-0 items-center justify-between gap-2">
        <div className="flex shrink-0 items-center gap-1.5 rounded-lg px-1 py-0.5">
          <Logo size={20} />
          <span className="text-[13px] font-semibold tracking-wide text-ink-strong">{t('归一')}</span>
          <span className="hidden text-[9px] font-medium tracking-[0.14em] text-ink-faint sm:inline">UNYRA</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onToggleExplorer && (
            <button
              type="button"
              title={t('资源管理器（Alt+R）')}
              aria-label={t('资源管理器')}
              aria-pressed={explorerOpen}
              onClick={onToggleExplorer}
              className={
                'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 transition-all ' +
                (explorerOpen
                  ? 'bg-seal/12 text-seal-deep ring-1 ring-inset ring-seal/25'
                  : 'text-ink-soft hover:bg-line/60 hover:text-ink')
              }
            >
              <span className="text-sky-500 dark:text-sky-400"><Menu size={15} /></span>
              <span className="text-[11px]">资源管理</span>
            </button>
          )}
          {hasActiveGoal && onToggleTopology && (
            <button
              type="button"
              title={t('拓扑图（双击 Ctrl）')}
              aria-label={t('拓扑图')}
              aria-pressed={topologyOpen}
              data-new-nodes={hasNewNodes || undefined}
              onClick={onToggleTopology}
              className={
                'relative flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 transition-all ' +
                (topologyOpen
                  ? 'bg-seal/12 text-seal-deep ring-1 ring-inset ring-seal/25'
                  : 'text-ink-soft hover:bg-line/60 hover:text-ink')
              }
            >
              <span className="text-violet-500 dark:text-violet-400"><Network size={14} /></span>
              <span className="text-[11px]">拓扑图</span>
              {hasNewNodes && (
                <span
                  data-topo-new-badge="true"
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-1.5 -right-1.5 rounded-full bg-seal px-1 py-px text-[7.5px] font-bold leading-none tracking-[0.06em] text-white shadow-sm ring-2 ring-card"
                >
                  NEW
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* 顶栏不再画面包屑：当前位置由页签标题表达，顶栏只留应用入口与全局入口 */}

      {/* 中段页签容器默认按内容宽度（flex-initial），不再用 flex-1 占满：
          页签右侧的空白留给顶栏本身（可拖动窗口），不当成一条点不动的假页签栏 */}
      <div
        ref={onTabsSlot}
        // 顶栏整条是 app-drag（拖窗口），而页签本体是 role="tab" 的 div：
        // 全局 no-drag 兜底只认 button/a/input/role=button，不认 role=tab，
        // 所以这一片必须自己声明 no-drag，否则按下页签会被当成拖窗口。
        // items-stretch：页签栏要占满顶栏的 40px。
        className="topbar-tabs no-drag flex min-w-0 max-w-full flex-initial items-stretch self-stretch"
      />

      {/* 页签栏中段之后不再挂应用页入口：设置 / 智能体已经做成「长得像页签的应用入口」，
          常驻在这块中段的最前面（同样 portal 进来，见 workspace/AppPageEntries），
          页签栏搬去副栏时它们**留在顶栏原地**——不跟着那条栏跑（用户 2026-12-02） */}

      {/* 右侧：更新 / 赞助 / 插件 / 工具 / 账号 / 窗口控制。保存状态、「新建目标」与「新页签」都不在顶栏——
          数据本就是实时保存的；新建目标与知识节点栏右上角那颗按钮是同一件事；
          新页签搬去了它真正长出来的地方（文档区页签栏最后一枚页签后面，见 TabBar 的 onNewTab） */}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {/* 更新入口：只有新版本**下载完成**之后它才存在，见 components/update/UpdateButton */}
        <UpdateButton onOpenUpdate={onOpenUpdate} />
        {/* 赞助支持独立开发入口：排在「插件」左边（用户 2026-12-06 定的位置）——
            悬停浮出赞赏码与致谢名单，见 components/sponsor/SponsorButton */}
        <SponsorButton />
        {/* 插件入口：悬停列出所有已启用插件，点一项打开插件自己画的配置页 */}
        {onOpenPluginPage && (
          <PluginButton onOpenPage={onOpenPluginPage} onOpenSettings={onOpenSettings} />
        )}
        {/* 工具入口：已整合截图、日程与计算器 */}
        {tools}
        <UserMenu
          user={user}
          onOpenUser={onOpenUser}
          onOpenSettings={onOpenSettings}
          onOpenUsage={onOpenUsage}
          onSignOut={onSignOut}
        />

        {/*
          主题：点一下在「跟随系统 → 浅色 → 深色」之间轮换。
          为什么是轮换而不是弹出三选一：它是个高频的小动作（夜里换成深色、白天换回来），
          轮换两次之内一定能到想要的档位，而菜单要「展开 → 选 → 收起」三步。
          图标本身就是当前档位（显示器 / 太阳 / 月亮），不必再解释。
        */}
        {/*
          主题：快速按钮只在「跟随系统 → 浅色 → 深色」之间轮换（高频的小动作）；
          粉 / 蓝 / 绿 / 纯白 / 纯黑这些独立配色是低频选择，入口归设置页——
          从扩展主题点这一下会先落到浅色，再点就是熟悉的三档轮换。
        <div className="mx-0.5 h-4 w-px bg-line/60" />

        <button
          type="button"
          title={t('主题：{0}（点击切换，右键看全部主题）', t(THEME_LABEL[appearance.theme]))}
          onContextMenu={(e) => {
            // 右键不弹系统的，弹完整的主题列表（低频的扩展配色走这条路，左键仍是三档快切）
            e.preventDefault()
            setThemeMenu({ x: e.clientX, y: e.clientY })
          }}
          onClick={() => {
            const next: ThemeMode =
              appearance.theme === 'system'
                ? 'light'
                : appearance.theme === 'light'
                  ? 'dark'
                  : appearance.theme === 'dark'
                    ? 'system'
                    : 'light'
            setAppearance({ ...getAppearance(), theme: next })
          }}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft transition-all hover:bg-line/60 hover:text-ink"
        >
          {appearance.theme === 'system' ? (
            <Monitor size={15} />
          ) : isDarkTheme(appearance.theme) ? (
            <Moon size={15} />
          ) : (
            <Sun size={15} />
          )}
        </button>

        {/* 公告：这里原先占位的是「文档」按钮（那个入口一直没做，现在整颗删掉，
            位置让给公告）。按钮自己订阅公告状态、自己画那颗未读红点（见
            components/notice/NoticeButton）——顶栏这一层保持纯展示。 */}
        {/* 局域网互联传输：手机扫码直连与意图文件传输 */}
        <LanButton onOpen={onOpenLan || (() => {})} />

        <NoticeButton onOpen={onOpenNotice} />


        <WindowControls />
      </div>
      </div>

      {/*
        主题菜单必须渲染在顶栏那个 div **外面**：顶栏的 backdrop-blur 会把自己变成
        fixed 定位的包含块，菜单的 fixed 坐标会被解释成「相对顶栏」，弹到视口外去。
      */}
      {themeMenu && (
        <ThemeMenu
          menu={themeMenu}
          current={appearance.theme}
          onPick={(mode) => {
            setAppearance({ ...getAppearance(), theme: mode })
            setThemeMenu(null)
          }}
          onClose={() => setThemeMenu(null)}
        />
      )}
    </>
  )
}

/**
 * 主题按钮的右键菜单：全部主题（含左键轮换里轮不到的扩展配色）一次列全。
 *
 * 左键仍是「跟随系统 → 浅色 → 深色」的三档快切（高频动作，两次之内必到）；
 * 暖纸、石墨、纯黑这些低频选择归这条菜单——不用再绕去设置页。
 * 每行左侧一枚小色板（这套主题的纸色 + 强调色圆点，见 lib/appearance 的 THEME_SWATCH），
 * 当前档位带一枚勾。
 */
function ThemeMenu({
  menu,
  current,
  onPick,
  onClose,
}: {
  menu: { x: number; y: number }
  current: ThemeMode
  onPick: (mode: ThemeMode) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  useDismissOn({ onClose })
  useClampToViewport(ref, menu)
  return (
    <div
      ref={ref}
      role="menu"
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      className="moji-in-soft fixed z-[70] max-h-[70vh] min-w-[172px] max-w-[240px] overflow-y-auto rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
    >
      {THEME_MODES.map((mode) => {
        const on = mode === current
        const swatch = THEME_SWATCH[mode]
        return (
          <button
            key={mode}
            type="button"
            role="menuitem"
            onClick={() => onPick(mode)}
            className={
              'flex w-full items-center gap-2.5 rounded-md py-1.5 pl-2 pr-2.5 text-left text-[12px] transition hover:bg-line/60 ' +
              (on ? 'font-medium text-ink-strong' : 'text-ink')
            }
          >
            {/* 色板：纸色打底、强调色一枚圆点——不看名字也能认出是哪套配色 */}
            <span
              aria-hidden="true"
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-line-strong"
              style={{ background: swatch.paper }}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: swatch.accent }} />
            </span>
            <span className="min-w-0 flex-1 truncate">{t(THEME_LABEL[mode])}</span>
            {on && <Check size={13} className="shrink-0 text-seal" />}
          </button>
        )
      })}
    </div>
  )
}

/* ---------- 文档列里的节点提示 / 空态 ---------- */

/**
 * 节点关系提示：还差哪些前置没掌握。
 *
 * 它原先挤在文档栏那一行里（与文档标签、试卷入口同一行）。页签接管那一行之后，
 * 这一块单独留在这里：它说的是**当前这个节点**的处境，与「正开着哪份文档」无关，
 * 因此不跟着页签走，也不必占页签栏的地方。不常出现，出现时才多占一行。
 *
 * 「前置已就绪，可以回溯」那一条**删掉了**（用户定的）：节点掌握之后，这一格顶上
 * 就冒出一条提示加一串跳转按钮，而掌握本身就是「可以往下走了」——该去哪儿由学习状态
 * 与那棵树说了算（状态现在是侧栏标题前的那颗标记）。一句每次都冒出来的提示，
 * 只会把正文往下挤。
 */
export function NodeHints(_props: { node?: KnowledgeNode; store?: LearnStore }) {
  return null
}

/**
 * 一个页签都没有时的文档区，同时也是「新页签」开出来的那一页（空白页签）。
 *
 * 页签是可以全部关掉的（右键菜单里就有「全部关闭」），那时给一句话说清去哪儿找东西，
 * 而不是留一片白——空白面板看起来像坏了。
 *
 * 它**没有卡片外壳**（用户定的）：它是画布上的落墨处，不是一张浮起来的卡片。
 * 版式按设计稿定的四条：
 * - 整体**上移**（不再垂直居中），从上方一块留白起步；
 * - 顶部是**应用标志**：不带徽章边框与底色，就是 logo 本身；
 * - 快捷入口的图标**加大、去掉边框与背景**，悬停反馈落在图标与文字的颜色上；
 * - 底部上下两栏：**收藏**在上、**最近打开**在下（原资源管理器侧栏的「最近打开」区挪到这里，
 *   见 learn/recents）；两栏都空时各自给一句「去哪儿攒」的说明。
 *
 * 快捷入口按用户定的顺序排：**新建目标 / 新建文件 / 本地文件 / 浏览网页**。
 * 「新建文件」就地换成一枚新建文件页签（还没有类型，保存时才定，见 learn/types 的 draft 分支），
 * 「新建目标」则开出一枚目标创建页——两者都在这张纸上就地发生，不弹窗。
 *
 * 数据与回调全部由 props 传入（收藏、最近打开、四个入口、拖拽提示），组件自己不读 store。
 */
export function EmptyDoc({
  onNewFile,
  onPickLocal,
  onOpenWeb,
  onNewGoal,
  hasGoals = true,
  favorites = [],
  favoriteTitleOf,
  onOpenFavorite,
  recents = [],
  onOpenRecent,
  onRemoveRecent,
}: {
  /** 新建文件：就地换成一枚临时编辑页签（见 learn/types 的 draft） */
  onNewFile?: () => void
  onPickLocal: () => void
  onOpenWeb?: () => void
  onNewGoal?: () => void
  /** 是否已有目标：没有时高亮新建目标入口，引导用户创建首个目标 */
  hasGoals?: boolean
  /** 收藏栏的数据：store.favorites（按收藏时间倒序展示，见下） */
  favorites?: FavoriteItem[]
  /** 收藏行的标题（节点名 / 考试名要现查，与侧栏收藏区共用一份） */
  favoriteTitleOf?: (ref: FavoriteRef) => string
  onOpenFavorite?: (ref: FavoriteRef) => void
  /** 最近打开栏的数据：recentOpens(store) 的那一份 */
  recents?: RecentOpen[]
  onOpenRecent?: (item: RecentOpen) => void
  /** 从最近打开里移除一条（节点只清最近时间，本地文件只移出列表，都不删本体） */
  onRemoveRecent?: (item: RecentOpen) => void
}) {
  /** 那一列相对时间（「刚刚」→「3 分钟前」）要跟着真实时间走：时钟只订在这一页上 */
  const now = useClock(30_000)
  /** 收藏按收藏时间倒序：这一栏是「快速入口」，刚收进来的排前面 */
  const favs = useMemo(() => [...favorites].sort((a, b) => b.at - a.at), [favorites])
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto p-6 text-center select-none animate-in fade-in duration-300">
      {/* 整体上移：从上方一块留白（8vh）起步，不再垂直居中 */}
      <div className="flex w-full max-w-[680px] flex-col items-center pt-[8vh] pb-10">
        {/* 应用标志：不带边框与底色，就是 logo 本身 */}
        <Logo size={52} />

        {/* 标题与副标题 */}
        <h3 className="mt-4 text-[16px] font-medium tracking-wide text-ink-strong">
          {t('书卷未启 · 随思落墨')}
        </h3>
        <p className="mt-1.5 max-w-[400px] text-[12px] leading-relaxed text-ink-soft">
          {t('点选左侧目录知识点开启研读，或通过下方快捷入口探索文件与网络。')}
        </p>

        {/* 快捷操作组：图标加大、去掉边框与背景，悬停反馈落在图标与文字上。
            四个入口**排成一行**（用户定的）：容器宽 680 时四张的说明文字都放得下，
            更窄时说明自动折行、卡片等高，不会挤坏；小屏退回一列。
            顺序也是用户定的：**新建目标 → 新建文件 → 本地文件 → 浏览网页**——
            从「开一门课」到「写点东西」「收一份文件」「看一个网页」，正好是从大到小四件事 */}
        <div className="mt-8 grid w-full grid-cols-1 gap-3 sm:grid-cols-4">
          {onNewGoal && (
            <QuickEntry
              icon={<Compass size={22} className="stroke-[1.75]" />}
              label={t('新建目标')}
              hint={t('创建学习体系与节点宇宙')}
              highlighted={!hasGoals}
              onClick={onNewGoal}
            />
          )}
          {onNewFile && (
            <QuickEntry
              icon={<FilePlus size={22} className="stroke-[1.75]" />}
              label={t('新建文件')}
              hint={t('空白编辑页 · 保存时定类型')}
              onClick={onNewFile}
            />
          )}
          <QuickEntry
            icon={<FolderOpen size={22} className="stroke-[1.75]" />}
            label={t('本地文件')}
            hint={t('Markdown / TXT / DOCX / EPUB')}
            onClick={onPickLocal}
          />
          {onOpenWeb && (
            <QuickEntry
              icon={<Globe size={22} className="stroke-[1.75]" />}
              label={t('浏览网页')}
              hint={t('双链速记与知识批注')}
              onClick={onOpenWeb}
            />
          )}
        </div>

        {/* 收藏 / 最近打开 两栏（用户定的：原侧栏的「最近打开」区挪到空白页上，上下排列，收藏在上、最近打开在下） */}
        <div className="mt-8 flex w-full flex-col gap-5 text-left">
          <BlankColumn title={t('收藏')} icon={<Star size={12} />}>
            {favs.length ? (
              <div className="max-h-[196px] overflow-y-auto">
                {favs.map((f) => (
                  <FavoriteRow
                    key={favoriteKey(f)}
                    item={f}
                    title={favoriteTitleOf ? favoriteTitleOf(f) : ''}
                    onOpen={onOpenFavorite ? () => onOpenFavorite(f) : undefined}
                  />
                ))}
              </div>
            ) : (
              <BlankColumnEmpty text={t('还没有收藏：在页签上右键即可收藏文档与网页')} />
            )}
          </BlankColumn>
          <BlankColumn title={t('最近打开')} icon={<History size={12} />}>
            {recents.length ? (
              <div className="max-h-[196px] overflow-y-auto">
                {recents.map((item) => (
                  <RecentRow
                    key={item.kind + ':' + item.id}
                    item={item}
                    now={now}
                    onOpen={() => onOpenRecent?.(item)}
                    onRemove={onRemoveRecent ? () => onRemoveRecent(item) : undefined}
                  />
                ))}
              </div>
            ) : (
              <BlankColumnEmpty text={t('还没有最近打开：读过的文档会记在这里')} />
            )}
          </BlankColumn>
        </div>

        {/* 底部拖拽与快捷操作提示 */}
        <div className="mt-6 flex items-center gap-1.5 text-[11px] text-ink-faint">
          <Sparkles size={11} className="text-seal/70" />
          <span>{t('小提示：可直接拖动外部文档或图片至窗口中任意位置查看')}</span>
        </div>
      </div>
    </div>
  )
}

/** 空白页上的快捷入口：图标加大、无边框无底色，悬停时图标与文字一起染上印章色 */
function QuickEntry({
  icon,
  label,
  hint,
  highlighted = false,
  onClick,
}: {
  icon: ReactNode
  label: string
  hint: string
  highlighted?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group relative flex flex-col items-center gap-2 rounded-xl px-2.5 py-3.5 transition-all duration-300 focus-visible:ring-2 focus-visible:ring-seal/50 cursor-pointer ${
        highlighted
          ? 'border border-seal/50 bg-seal/[0.08] shadow-[0_0_24px_rgba(168,67,47,0.25)] ring-1 ring-seal/40 animate-[pulse_2.2s_ease-in-out_infinite] hover:bg-seal/[0.14] hover:shadow-[0_0_32px_rgba(168,67,47,0.38)] hover:scale-[1.03]'
          : 'hover:bg-line/40'
      }`}
    >
      {highlighted && (
        <span className="absolute -top-2.5 rounded-full bg-seal px-2 py-0.5 text-[9.5px] font-medium tracking-wider text-white shadow-sm">
          {t('推荐首选')}
        </span>
      )}
      <span className={`transition-colors ${highlighted ? 'text-seal' : 'text-ink-soft group-hover:text-seal'}`}>
        {icon}
      </span>
      <span
        className={`text-[12.5px] font-medium transition-colors ${
          highlighted ? 'font-semibold text-seal-deep' : 'text-ink group-hover:text-seal-deep'
        }`}
      >
        {label}
      </span>
      <span className={`text-[10.5px] ${highlighted ? 'text-seal/80' : 'text-ink-faint'}`}>{hint}</span>
    </button>
  )
}

/** 空白页底部两栏共同的骨架：一枚小图标 + 栏名 + 内容（或空态说明） */
function BlankColumn({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="flex items-center gap-1.5 px-2 pb-1 text-ink-faint">
        {icon}
        <span className="text-[11px] font-medium">{title}</span>
      </div>
      {children}
    </section>
  )
}

/** 栏空着时的一句话：说清「去哪儿攒」，而不是干摆一个空壳 */
function BlankColumnEmpty({ text }: { text: string }) {
  return <div className="px-2 py-2 text-[11px] leading-relaxed text-ink-faint/80">{text}</div>
}

/**
 * 收藏一行的紧凑版：侧栏 FavRow 的轻装（这里不打右键菜单、不拖拽，点一下就开）。
 * 图示与侧栏同一套：网页用站点图标，其余类型用类型图标——同一个东西在哪儿都长一样。
 */
function FavoriteRow({ item, title, onOpen }: { item: FavoriteItem; title: string; onOpen?: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={item.kind === 'web' ? item.url : item.kind === 'local' ? item.path : title}
      className="flex w-full items-center gap-1.5 rounded-md py-1 pl-1.5 pr-1.5 text-left transition hover:bg-line/40"
    >
      {item.kind === 'web' ? (
        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
          <WebTabTypeIcon favicon={item.icon} size={13} />
        </span>
      ) : (
        <DocTypeIcon kind={item.kind} size={13} />
      )}
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{title}</span>
    </button>
  )
}
