/**
 * 数据中转站（relay）的对象形状：目标级共享的「中转台」，任何 agent / work 都能按 name 存取。
 *
 * 与旧 tmp 的区别：
 * 1. 作用域从「按节点分桶」改为「按目标共享」——中转的意义就是让角色、多个 work 之间交接数据；
 * 2. 不再有存活时间（TTL）：条目一直留到被覆盖或删除；
 * 3. 每条数据带 name / description / tags 与自动维护的 logs（时间 / 操作 / 操作者，写入时多一条快照）。
 */

/** 可读写的业务字段（logs 只记录这三者的读写） */
export type RelayField = 'data' | 'description' | 'tags'

/** 日志操作类型 */
/** 日志里的操作：删除会连日志一起消失，所以只有这三种 */
export type RelayOp = 'create' | 'read' | 'update'

/** 日志里的操作者：谁读写了这条数据 */
export interface RelayActor {
  /** role = 角色层自己；work = 某个 work；host = 超文档桥等宿主；user = 用户 */
  kind: 'role' | 'work' | 'host' | 'user'
  /** 角色 voice / work id / 宿主标识 */
  id: string
  /** 展示名，便于日志直接读 */
  name?: string
}

/** 写入快照：记录这次写入的字段与值（大值截断，只留长度） */
export interface RelaySnapshot {
  fields: RelayField[]
  values: Partial<Record<RelayField, unknown>>
  /** 快照序列化后的字符数 */
  chars: number
  /** 超过上限时为 true，此时 values 为空、只保留 chars */
  truncated?: boolean
}

/** 一条读写日志 */
export interface RelayLogEntry {
  id: string
  /** 毫秒时间戳 */
  at: number
  op: RelayOp
  actor: RelayActor
  fields: RelayField[]
  /** 仅写入（create / update）带快照 */
  snapshot?: RelaySnapshot
  /** 读日志被合并的次数（同一操作者短时间重复读同字段时不再追加条目） */
  count?: number
}

/** 一条中转数据 */
export interface RelayRecord {
  /** 数据标识符，也是 book 的键 */
  name: string
  description: string
  tags: string[]
  data: unknown
  createdAt: number
  updatedAt: number
  /** 写入代次：每成功写入一次 +1，用于判断读到的是不是最新形态 */
  revision: number
  logs: RelayLogEntry[]
}

/** 一个目标的全部中转数据：name → record */
export type RelayBook = Record<string, RelayRecord>

/** goalId → book */
export type RelayStore = Record<string, RelayBook>