/**
 * 记忆域类型。
 *
 * 两条作用域，互不混用：
 * - `work`：工作记忆，只属于某个 Agent 实体，并且只在它当前目标里可见；
 * - `long`：长期记忆，只属于某个 Agent 实体，但对这个 Agent 的所有目标可见。
 *
 * 没有公共记忆：记忆一律挂在 Agent 实体上，由 role 层读写。
 */

export type MemoryType = 'work' | 'long'

/** 一条记忆（见 learn/memory）；type 与它所在的分区保持一致 */
export interface MemoryItem {
  /** 唯一标识：api.memory.update / delete 都按它认条目 */
  uuid: string
  /** 关键词：检索与展示用（一条记忆可以挂多个） */
  keys: string[]
  /** 标题：一行说清这条记忆是什么 */
  title: string
  /** 详细内容（Markdown 纯文本，给人与模型读） */
  content: string
  /** 创建时间（毫秒） */
  createAt: number
  /** 最后更新时间（毫秒） */
  updateAt: number
  type: MemoryType
}

/** 单个 agent 的个人记忆：长期跨目标 + 工作按目标 */
export interface PersonalMemory {
  long: MemoryItem[]
  work: Record<string, MemoryItem[]>
}

/**
 * 记忆库：按 Agent id 分，每个 role 一份，内部再分 `long` 与 `work`。
 *
 * `AgentEntity.memory` 就是这里的单个 `PersonalMemory`；role 层的 memory API
 * 只读写当前实体这一份。落盘时长期记忆进 state.json，工作记忆按目标归档进
 * `docs/{目标}/mind.json`。
 */
export interface MemoryStore {
  personal: Record<string, PersonalMemory>
}
