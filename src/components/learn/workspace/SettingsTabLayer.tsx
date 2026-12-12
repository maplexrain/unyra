/**
 * 设置页的宿主层。
 *
 * 只挂当前显示的设置页：隐藏时直接卸载，不再让 SettingsPanel / 外观设置
 * 在 display:none 里跟着学习区每次 store 更新重渲染。设置分页、草稿都落盘/
 * 存在 localStorage，重新打开会按保存的状态恢复；滚动位置不保留是这个取舍的代价。
 */
import type { LearnTab } from '../../../learn/types'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { SettingsPage } from '../../settings/SettingsPage'

export function SettingsTabLayer({
  tabs,
  activeId,
  ctx,
}: {
  tabs: LearnTab[]
  activeId: string | null
  ctx: GroupBodyCtx
}) {
  const tab = tabs.find((t) => t.id === activeId)
  if (!tab) return null
  return (
    <div
      key={tab.id}
      className="absolute inset-0 z-10 flex min-h-0 min-w-0"
    >
      <SettingsPage ctx={ctx} />
    </div>
  )
}
