/**
 * 被分离出页签列表、但**长得仍然像页签**的两颗应用入口：设置 / 智能体。
 *
 * 为什么不画成图标按钮（上一版）：它们本来就是页签，只是不再跟着文档页签滚动、被右键
 * 「全部关闭」扫到、被拖来拖去。所以这里用与页签**同一套**的样式（同一个 `moji-tab`
 * 类、同一个高度、同样的图标+标题、同样的按下底色）排在页签栏**最前面**，
 * 后面用一条细线与真正的文档页签分开——一眼能看出「这是两页应用，不是文档」。
 *
 * 按下态（`active`）由调用方给：顶栏形态下读**全局激活**（设置页亮着就亮设置），
 * 副栏形态下传 null——那时点亮的是副栏自己的激活，与这两页无关（激活态是分离的）。
 */
import { Bot, Settings2 } from 'lucide-react'
import { t } from '../../../i18n'

export type AppPageKind = 'settings' | 'agentTeam'

export interface AppPageEntriesProps {
  /** 哪一页正显示着；null = 这两页都没显示（或副栏形态下不参与点亮） */
  active: AppPageKind | null
  onOpenSettings: () => void
  onOpenAgentTeam: () => void
}

/** 与 TabStrip 里的页签同一套外观：高度撑满整条栏、图标 + 标题、激活时抬底色 */
function entryClass(on: boolean): string {
  return (
    'moji-tab moji-press relative flex h-full shrink-0 cursor-pointer items-center gap-1.5 px-2.5 text-[12px] select-none ' +
    (on ? 'z-10 bg-card font-medium text-ink-strong' : 'text-ink-soft hover:bg-line/50 hover:text-ink')
  )
}

export function AppPageEntries({ active, onOpenSettings, onOpenAgentTeam }: AppPageEntriesProps) {
  return (
    <>
      <div className="flex shrink-0 items-stretch gap-[3px] pl-2">
        <button
          type="button"
          role="tab"
          aria-selected={active === 'settings'}
          title={t('设置')}
          onClick={onOpenSettings}
          className={entryClass(active === 'settings')}
        >
          <Settings2 size={14} className="shrink-0 opacity-80" />
          <span className="truncate">{t('设置')}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={active === 'agentTeam'}
          title={t('智能体')}
          onClick={onOpenAgentTeam}
          className={entryClass(active === 'agentTeam')}
        >
          <Bot size={14} className="shrink-0 opacity-80" />
          <span className="truncate">{t('智能体')}</span>
        </button>
      </div>
      {/* 应用页与文档页签之间的细线：与「固定页签 / 普通页签」那条同款 */}
      <div className="flex shrink-0 items-center px-0.5 self-stretch">
        <span aria-hidden="true" className="h-4 w-px bg-line-strong/60" />
      </div>
    </>
  )
}
