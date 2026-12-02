import { useState, type ReactNode } from 'react'
import TabButton from './TabButton'
import { BookOpen, Brain, FolderCheck } from 'lucide-react'
import type { AgentSettings } from '../agent/settings'
import type { LearningGoal, MemoryStore } from '../learn/types'
import type { MemoryInput, MemoryPatch } from '../learn/memory'
import { PermissionsTab } from './agent-settings/PermissionsTab'
import { MemoryTab } from './agent-settings/MemoryTab'
import { ApiDocsTab } from './agent-settings/ApiDocsTab'
import { t } from '../i18n'

/**
 * 超级导师设置。文档区的一枚页签，数据与全局设置分开（见 agent/settings）：
 * 全局设置管「模型与 API Key」，这里管「这个 Agent 自身具备哪些能力」。
 *
 * 分页只剩三页——都是**用得上的东西**：
 * - 「记忆」：导师跨对话记下的东西——工作记忆（目标级）与长期记忆（跨目标）(Memory)。
 * - 「Execute API」：智能体能调用的那套 API 的签名手册。
 * - 「权限」：真实文件系统访问白名单与安全沙箱边界授权。
 *
 * 原先还有「对话（压缩阈值）/ 对外 MCP 服务 / 工具与上下文 / 开发者模式」四页：
 * 要么是没人配一次就不会再看的旋钮（压缩阈值），要么整套业务已经下线（对外 MCP 服务、
 * 上下文健康检测与前缀门禁），要么是调试开关寄生在这里（开发者模式）——一并删掉，
 * 不再留只在设置页里活着的那半个功能。
 */

interface Props {
  settings: AgentSettings
  hasKey: boolean
  /** 「提供商 · 模型」，说明这些设置作用在谁身上 */
  model: string
  onChange: (next: AgentSettings) => void
  /** 学习目标清单（记忆管理页用） */
  goals?: LearningGoal[]
  /** 记忆库：长期跨目标 + 工作按目标（见 learn/memory） */
  memory?: MemoryStore
  /** 当前目标：新建工作记忆时的默认归属 */
  activeGoalId?: string | null
  onMemoryCreate?: (input: MemoryInput) => void
  onMemoryUpdate?: (uuid: string, patch: MemoryPatch) => void
  onMemoryDelete?: (uuid: string) => void
  onMemoryClearWork?: (goalId: string) => void
  onToast?: (msg: string) => void
  /** 左栏顶部的「常规 / 智能体」切换（由 SettingsPage 注入） */
  sectionSwitch?: ReactNode
}

type TabKey = 'memory' | 'api-docs' | 'permissions'

const TAB_KEY = 'moji:agent-settings:tab'

const TABS: Array<{ key: TabKey; label: string; icon: typeof Brain }> = [
  { key: 'memory', label: '记忆管理', icon: Brain },
  { key: 'api-docs', label: 'Execute API', icon: BookOpen },
  { key: 'permissions', label: '权限设置', icon: FolderCheck },
]

/** 每一页抬头那句话（正文各自在里面再写细的） */
const TITLE: Record<TabKey, string> = {
  memory: '导师记忆管理 (Memory)',
  'api-docs': 'Execute API 文档',
  permissions: '权限设置与安全沙箱',
}

const savedTab = (): TabKey => {
  try {
    const v = localStorage.getItem(TAB_KEY)
    // 老版本存下来的是已删掉的分页（chat / serve / tools / dev）：不认识就回落到记忆
    if (v === 'memory' || v === 'api-docs' || v === 'permissions') return v
  } catch {
    // localStorage 不可用时回落到第一页
  }
  return 'memory'
}

const rememberTab = (key: TabKey): void => {
  try {
    localStorage.setItem(TAB_KEY, key)
  } catch {
    // ignore
  }
}

export default function AgentSettingsPanel({
  settings,
  hasKey,
  model,
  onChange,
  goals = [],
  memory = { personal: {} },
  activeGoalId = null,
  onMemoryCreate = () => {},
  onMemoryUpdate = () => {},
  onMemoryDelete = () => {},
  onMemoryClearWork = () => {},
  onToast = () => {},
  sectionSwitch,
}: Props) {
  const [tab, setTab] = useState<TabKey>(savedTab)

  const select = (key: TabKey): void => {
    setTab(key)
    rememberTab(key)
  }

  /** 记忆分页的徽标：每个 Agent 实体的长期与工作记忆 */
  const totalMemoryCount = Object.values(memory.personal ?? {}).reduce(
    (acc, p) =>
      acc + (p.long?.length ?? 0) + Object.values(p.work ?? {}).reduce((n, items) => n + items.length, 0),
    0,
  )
  const allowedDirsCount = (settings.permissions?.allowedDirs || []).length

  return (
    <div className="settings-flat flex h-full min-h-0 w-full min-w-0 bg-paper">
      {/* 左侧导航栏 */}
      <nav className="flex w-[196px] shrink-0 flex-col gap-1 border-r border-line bg-paper-deep px-3 py-3.5 overflow-y-auto select-none">
        {sectionSwitch ? <div className="mb-1.5 shrink-0">{sectionSwitch}</div> : null}
        {/* Tab 导航项 */}
        <div className="flex flex-col gap-1 pt-1">
          {TABS.map((tb) => {
            let badgeText: string | number | undefined
            if (tb.key === 'memory' && totalMemoryCount > 0) badgeText = totalMemoryCount
            else if (tb.key === 'permissions' && allowedDirsCount > 0) badgeText = allowedDirsCount

            return (
              <TabButton
                key={tb.key}
                icon={tb.icon}
                label={t(tb.label)}
                active={tab === tb.key}
                onClick={() => select(tb.key)}
                badge={
                  badgeText !== undefined ? (
                    <span
                      className={`rounded-full px-1.5 py-px text-[10px] font-medium ${
                        tab === tb.key
                          ? 'bg-seal/15 text-seal-deep font-semibold'
                          : 'bg-line/60 text-ink-faint'
                      }`}
                    >
                      {badgeText}
                    </span>
                  ) : undefined
                }
              />
            )
          })}
        </div>

        {/* 底部当前生效模型微卡片 */}
        <div className="mt-auto border-t border-line/60 pt-3">
          <div className="rounded-xl border border-line bg-card/60 p-2.5 shadow-2xs">
            <div className="flex items-center gap-1.5 text-[10px] font-medium text-ink-faint">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              <span>{t('当前生效模型')}</span>
            </div>
            <div className="mt-1 truncate text-[11.5px] font-semibold text-ink-strong" title={model || t('尚未选择模型')}>
              {model || t('未配置模型')}
            </div>
            <p className="mt-0.5 text-[9.5px] text-ink-faint line-clamp-1">
              {hasKey ? t('API Key 已就绪') : t('需在全局设置配置 Key')}
            </p>
          </div>
        </div>
      </nav>

      {/* 右侧内容展示区 */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* 头部标题与自动保存状态 */}
        <header className="flex shrink-0 items-center justify-between border-b border-line px-6 py-3.5 bg-paper">
          <div>
            <h2 className="text-[15px] font-bold text-ink-strong">{t(TITLE[tab])}</h2>
          </div>
        </header>

        {/* 内容视图路由 */}
        <div className={`settings-page-body ${tab === 'api-docs' ? 'flex-1 min-h-0 overflow-hidden' : 'flex-1 min-h-0 overflow-y-auto'}`}>
          {tab === 'memory' ? (
            <MemoryTab
              goals={goals}
              memory={memory}
              activeGoalId={activeGoalId}
              onCreate={onMemoryCreate}
              onUpdate={onMemoryUpdate}
              onDelete={onMemoryDelete}
              onClearWork={onMemoryClearWork}
              onToast={onToast}
            />
          ) : tab === 'api-docs' ? (
            <ApiDocsTab />
          ) : (
            <PermissionsTab settings={settings} onChange={onChange} />
          )}
        </div>
      </div>
    </div>
  )
}
