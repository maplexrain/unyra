/**
 * 设置页的顶部分页（常规 / 智能体）。
 *
 * 两个面板原先各占一枚文档页签；合并后只有一枚 settings 页签，分页状态放在这里，
 * 打开「智能体设置」入口时只需切到 agent 分页，不再开第二枚页签。
 * 默认永远是「常规」；只有全局智能体入口会显式切到 agent。
 */
export type SettingsSection = 'general' | 'agent'

function read(): SettingsSection {
  // 不读上次的选择：设置页默认就是常规。全局智能体入口在打开前显式 setSettingsSection('agent')。
  return 'general'
}

let current: SettingsSection = read()
const listeners = new Set<() => void>()

export function getSettingsSection(): SettingsSection {
  return current
}

export function subscribeSettingsSection(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setSettingsSection(section: SettingsSection): void {
  if (current === section) return
  current = section
  for (const listener of listeners) listener()
}
