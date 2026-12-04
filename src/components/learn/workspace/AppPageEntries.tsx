/**
 * 被分离出页签列表的两颗应用入口：设置 / 智能体。
 *
 * 它们是**应用级页面**，不是文档页签：不跟文档页签一起滚动、不被右键「全部关闭」扫到、
 * 不被拖来拖去，也**不随页签栏换落点**——页签栏在副栏形态下整条搬进副栏，这两颗留在
 * 顶栏原地（用户 2026-12-02：「不要跟着 tab 栏跑」）。
 *
 * 但外观要和页签**一模一样**（用户同一条口径的第二半）：同一个 `moji-tab` 类、同样的满栏
 * 高度、同样的图标 + 标题、激活时同样抬 `bg-card`、同样在激活时画 2px 的下边框
 * （页签那边由整条栏共用的 glider 画，这里只有静态一颗，所以自己画——见 workspace.css
 * 的 .moji-app-entry）。后面跟一条与「固定页签 / 普通页签」同款的细线，说明「这两页
 * 和后面那批文档不是一类」。
 *
 * 摆放：由 GroupBody 算好后 portal 进顶栏中段的页签槽，排在页签栏**前面**（栏首）。
 * 顶栏形态与副栏形态都只画这一份：副栏里的那条栏只有文档页签。
 */
import { Bot, Settings2 } from 'lucide-react'
import { t } from '../../../i18n'

export type AppPageKind = 'settings' | 'agentTeam'

export interface AppPageEntriesProps {
  /** 哪一页正显示着；null = 这两页都没显示。副栏形态下全局激活仍是智能体页，照常点亮 */
  active: AppPageKind | null
  onOpenSettings: () => void
  onOpenAgentTeam: () => void
  /** 后面还跟不跟一条与文档页签分开的细线：副栏形态下顶栏只剩这两颗，后面没东西可分隔 */
  divider?: boolean
  /**
   * 当前有没有打开的目标：智能体页是「对着某个目标聊」，没有目标时它没有意义，
   * 这颗入口就不画（设置页与目标无关，一直留着）。
   */
  hasGoal?: boolean
}

/** 与 TabStrip 里的页签同一套外观：高度撑满整条栏、图标 + 标题、激活时抬底色 */
function entryClass(on: boolean): string {
  return (
    'moji-tab moji-app-entry moji-press relative flex h-full shrink-0 cursor-pointer items-center gap-1.5 px-2.5 text-[12px] select-none ' +
    (on ? 'z-10 bg-card font-medium text-ink-strong' : 'text-ink-soft hover:bg-line/50 hover:text-ink')
  )
}

export function AppPageEntries({
  active,
  onOpenSettings,
  onOpenAgentTeam,
  divider = true,
  hasGoal = true,
}: AppPageEntriesProps) {
  return (
    <>
      <div className="flex h-full shrink-0 items-stretch gap-[3px] pl-2">
        <button
          type="button"
          role="tab"
          aria-selected={active === 'settings'}
          title={t('设置')}
          onClick={onOpenSettings}
          className={entryClass(active === 'settings')}
        >
          <span className="shrink-0 text-amber-500 dark:text-amber-400"><Settings2 size={14} className="shrink-0" /></span>
          <span className="truncate">{t('设置')}</span>
        </button>
        {hasGoal && (
          <button
            type="button"
            role="tab"
            aria-selected={active === 'agentTeam'}
            title={t('智能体')}
            onClick={onOpenAgentTeam}
            className={entryClass(active === 'agentTeam')}
          >
            <span className="shrink-0 text-emerald-500 dark:text-emerald-400"><Bot size={14} className="shrink-0" /></span>
            <span className="truncate">{t('智能体')}</span>
          </button>
        )}
      </div>
      {/* 应用页与文档页签之间的细线：与「固定页签 / 普通页签」那条同款 */}
      {divider && (
        <div className="flex shrink-0 items-center px-0.5 self-stretch">
          <span aria-hidden="true" className="h-4 w-px bg-line-strong/60" />
        </div>
      )}
    </>
  )
}
