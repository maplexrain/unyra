/**
 * 设置页的常驻保活层。
 *
 * 设置页签开着就挂在 DOM 里，切去文档 / 聊天只加 hidden，不卸载：
 * 左栏分页、输入框草稿与滚动位置都能保留。当前设置页签由 activeId 决定。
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
  if (tabs.length === 0) return null
  return (
    <>
      {tabs.map((t) => {
        const visible = t.id === activeId
        return (
          <div
            key={t.id}
            className={`absolute inset-0 z-10 flex min-h-0 min-w-0 ${visible ? '' : 'hidden pointer-events-none'}`}
          >
            <SettingsPage ctx={ctx} />
          </div>
        )
      })}
    </>
  )
}
