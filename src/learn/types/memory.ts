/**
 * 记忆域类型。
 *
 * 三条作用域，互不混用：
 * - `public`：公共记忆，同一用户下所有 role / work 都能读，跨目标；
 * - `work`：个人工作记忆，只属于某个 agent，并且只在它当前目标里可见；
 * - `long`：个人长期记忆，只属于某个 agent，但对这个 agent的所有目标可见。
 *
 * 公共记忆与个人记忆分开放；个人记忆再按 agent id 分，agent 内部再分 work / long。
 */

export type MemoryType = 'public' | 'work' | 'long'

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
 * 记忆库。
 *
 * - `public` 放公共记忆；
 * - `personal` 按 agent id 分：每个 role / work 一份，内部再分 `long` 与 `work`。
 *
 * 落盘：公共与个人长期进 state.json；个人工作按目标归档进 `docs/{目标}/mind.json`。
 */
export interface MemoryStore {
  public: MemoryItem[]
  personal: Record<string, PersonalMemory>
}
