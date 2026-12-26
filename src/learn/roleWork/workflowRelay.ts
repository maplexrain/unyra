/**
 * 工作流触发的数据通道：**启动数据走数据中转站，消息里只带索引名**。
 *
 * 旧做法是把整段「工作流指令 + 启动参数」塞进群聊消息的 `extra` 折叠块：模型看到的是
 * 一份渲染过的指令，参数以卡片形式挂在气泡下面。这有两个问题：
 * 1. 每加一个工作流就要维护一份指令模板与参数渲染，重复且容易漂移；
 * 2. 指令卡是宿主拼出来的，agent 并不能自主决定"要读什么数据"。
 *
 * 现在统一成：用户触发 → 宿主把启动数据写进 relay（一个带唯一名字的条目）→ 群聊里发一句
 * 自然语言消息，只引用这个索引名 → agent 自己 `api.relay.get({ name })` 读出参数再按 skill 执行。
 *
 * 唯一性：名字形如 `wf.<workflow>.<base36 时间><随机后缀>`，写入前对当前目标的 relay 表做碰撞
 * 检查（同一毫秒连点也不会互相覆盖），条目一旦被删也不会被同名复用（时间戳+随机后缀）。
 */
import { RelayBookVars, RelayError, relayBookOf, withRelayBook } from '../../lib/relayStore'
import type { LearnStore, RelayActor } from '../types'
import type { WorkflowRow } from '../workflows'
import { t } from '../../i18n'

/** 条目上统一的标签，方便 `relay.list({ tag: 'workflow' })` 一次看全所有触发的启动数据 */
export const WORKFLOW_RELAY_TAG = 'workflow'

/** 工作流条目名的前缀：消息里一眼能看出这是宿主写的工作流启动数据 */
export const WORKFLOW_RELAY_PREFIX = 'wf.'

/** 内置工作流对应的 skill id（内置 skill 目录就是 `workflow-<id>`）；注册型工作流没有 skill */
export function workflowSkillOf(row: Pick<WorkflowRow, 'id' | 'tier'>): string | null {
  return row.tier === 'builtin' ? `workflow-${row.id}` : null
}

/** 名字里只留小写字母数字和连字符，避免模型引用时被标点干扰 */
function slugOf(workflowId: string): string {
  const slug = workflowId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
  return slug || 'flow'
}

/** base36 时间戳 + 随机后缀：同一毫秒多次触发也能区分 */
function nonceOf(now: number): string {
  const stamp = Math.max(0, Math.floor(now)).toString(36)
  const rand = Math.random().toString(36).slice(2, 7) || 'x'
  return stamp + rand
}

/**
 * 生成一个在当前 relay 表里没被占用的索引名。理论碰撞概率极低，仍然做碰撞检查：
 * 工作流连点几十次也不会两条共用一个名字。
 */
export function uniqueWorkflowRelayName(book: Record<string, unknown>, workflowId: string, now = Date.now()): string {
  const head = `${WORKFLOW_RELAY_PREFIX}${slugOf(workflowId)}.`
  for (let i = 0; i < 12; i += 1) {
    const name = (head + nonceOf(now + i)).slice(0, 64)
    if (!book[name]) return name
  }
  // 极端的同毫秒连点：追加序号保证一定唯一
  const base = (head + nonceOf(now)).slice(0, 60)
  for (let i = 1; i < 1000; i += 1) {
    const name = `${base}-${i}`
    if (!book[name]) return name
  }
  throw new Error('cannot allocate a unique workflow relay name')
}

export interface WorkflowRelayInput {
  store: LearnStore
  goalId: string
  row: Pick<WorkflowRow, 'id' | 'name' | 'tier'>
  params?: Record<string, string | number>
  nodeId?: string | null
  hint?: string
  now?: number
  actor?: RelayActor
}

export interface WorkflowRelayResult {
  store: LearnStore
  /** 消息里引用的索引名（写入即唯一） */
  name: string
}

/**
 * 把一次工作流触发的启动数据写进目标级 relay，返回写后的 store 与索引名。
 * 写入失败（例如中转站满）返回 error 文案，调用方提示用户而不是继续跑一轮空上下文。
 */
export function writeWorkflowRelay(input: WorkflowRelayInput): WorkflowRelayResult | { error: string } {
  const book = relayBookOf(input.store, input.goalId)
  const name = uniqueWorkflowRelayName(book, input.row.id, input.now)
  const topic =
    typeof input.params?.topic === 'string'
      ? input.params.topic
      : typeof input.params?.title === 'string'
        ? input.params.title
        : undefined
  let next = book
  const vars = new RelayBookVars({
    goalId: input.goalId,
    records: book,
    // 启动数据由宿主写入（用户点了一下，但不是模型/用户手输），日志里按 host 记，谁是数据来源一目了然
    actor: input.actor ?? { kind: 'host', id: 'workflow' },
    ...(input.now ? { now: () => input.now as number } : {}),
    onChange: (written) => {
      next = written
    },
  })
  try {
    vars.put({
      name,
      description: t('Startup data for the "{0}" workflow', input.row.name),
      tags: [WORKFLOW_RELAY_TAG, input.row.id.slice(0, 32)],
      data: {
        workflow: input.row.id,
        label: input.row.name,
        relayName: name,
        ...(workflowSkillOf(input.row) ? { skill: workflowSkillOf(input.row) } : {}),
        ...(input.params && Object.keys(input.params).length ? { params: input.params } : {}),
        ...(input.nodeId ? { nodeId: input.nodeId, targetNodeId: input.nodeId } : {}),
        ...(topic ? { topic } : {}),
        ...(input.hint ? { hint: input.hint } : {}),
      },
    })
  } catch (err) {
    if (err instanceof RelayError) return { error: err.message }
    return { error: err instanceof Error ? err.message : String(err) }
  }
  return { store: withRelayBook(input.store, input.goalId, next), name }
}

/**
 * 派发消息：一句自然语言，只说"点了哪个工作流 + 数据在哪个索引名"。
 * 不再把指令正文和参数铺在消息里——agent 自己读 relay，参数改了也不需要动文案。
 */
export function workflowDispatchText(input: {
  /** 群聊里 @ 的接收方名字；私有通道为空 */
  roleName?: string
  label: string
  /** relay 条目的索引名 */
  name: string
  skill: string | null
}): string {
  const lead = input.roleName ? `@${input.roleName} ` : ''
  return input.skill
    ? t(
        '{0}The user started the "{1}" workflow. Its startup data is in the relay under {2}: await api.relay.get({ name: "{2}" }) to read params / nodeId, then follow skill "{3}".',
        lead,
        input.label,
        input.name,
        input.skill,
      )
    : t(
        '{0}The user started the "{1}" workflow. Its startup data is in the relay under {2}: await api.relay.get({ name: "{2}" }) to read params / nodeId, then follow the matching procedure.',
        lead,
        input.label,
        input.name,
      )
}