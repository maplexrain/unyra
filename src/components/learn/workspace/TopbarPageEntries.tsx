/**
 * 顶栏的两颗**应用页入口**：设置 / 智能体。
 *
 * 它们原先就是页签条里的两枚页签，被分离出来放在这里（用户口径：这两页不该跟文档页签
 * 一起滚动、被右键「全部关闭」扫到、被拖来拖去）。所以它们不是新功能，只是换了落点。
 *
 * 按下态读的是**全局激活页签**（见 topbarAppEntries 的说明）：设置页正显示着 → 设置亮；
 * 智能体页正显示着 → 智能体亮。副栏形态下全局激活停在智能体页，于是智能体亮着、
 * 而副栏自己那条页签条的高亮与这里无关（激活态是分离的）。
 *
 * 为什么单独一个文件：chrome.tsx 顶部写着「纯展示、不碰状态」，这两颗入口要订阅信号，
 * 放在那里会把那条规矩弄糊。
 */
import { Bot, Settings2 } from 'lucide-react'
import { t } from '../../../i18n'
import { useActiveAppPage, useAppPageActions } from './topbarAppEntries'

/** 顶栏里一颗应用入口；样式与左边的资源管理/拓扑图按钮同一套 */
function EntryButton({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string
  pressed: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={
        'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 transition-all cursor-pointer ' +
        (pressed
          ? 'bg-seal/12 text-seal-deep ring-1 ring-inset ring-seal/25'
          : 'text-ink-soft hover:bg-line/60 hover:text-ink')
      }
    >
      {children}
    </button>
  )
}

export function TopbarPageEntries() {
  const active = useActiveAppPage()
  const actions = useAppPageActions()
  // 文档区还没挂上（或这一格没有页签能力）时不画：点了没反应比不显示更糟
  if (!actions) return null
  return (
    <div className="no-drag flex shrink-0 items-center gap-0.5 self-center pl-1.5">
      <EntryButton label={t('设置')} pressed={active?.kind === 'settings'} onClick={actions.openSettings}>
        <Settings2 size={15} />
        <span className="text-[11px]">{t('设置')}</span>
      </EntryButton>
      <EntryButton label={t('智能体')} pressed={active?.kind === 'agentTeam'} onClick={actions.openAgentTeam}>
        <Bot size={15} />
        <span className="text-[11px]">{t('智能体')}</span>
      </EntryButton>
    </div>
  )
}
