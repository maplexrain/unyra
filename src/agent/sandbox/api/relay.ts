/**
 * api.relay.*: 数据中转站（目标级共享的数据交接台）。
 *
 * 设计要点：
 * - **目标级**：同一目标下角色、各个 work、不同 agent 共用一张台子，按 name 交接；不是节点级暂存。
 * - **没有存活时间**：条目一直留到被覆盖或删除。
 * - **对象化**：每条是 `{ name, description, tags, data, logs }`；description/tags 让模型不读 data 也能挑对条目；
 *   logs 由 relayStore 自动维护（时间 / 操作 / 操作者，写入时带快照），不通过本层写。
 * - **省上下文**：list 只回元数据；get 支持只取单个字段；data 上限 200k，超过请写 @files 并只放路径。
 */
import { RelayBookVars, RelayError, RELAY_DATA_MAX_CHARS, RELAY_LIST_LIMIT } from '../../../lib/relayStore'
import type { RelayField } from '../../../learn/types'
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions } from '../types'

const GET_MODES = ['data', 'description', 'tags', 'logs', 'meta', 'all'] as const
type GetMode = (typeof GET_MODES)[number]

function failure(err: unknown): { ok: false; code?: string; error: string } {
  if (err instanceof RelayError) return { ok: false, code: err.code, error: err.message }
  return { ok: false, error: err instanceof Error ? err.message : String(err) }
}

/** name 可以位置传参，也可以放在对象里（两种写法都接受，少一次"参数形状"失败） */
function nameOf(args: unknown[]): unknown {
  const first = args[0]
  if (first && typeof first === 'object' && !Array.isArray(first)) return asRecord(first).name
  return first
}

/** get 的第二个参数：字段名（字符串）或 `{ field }` */
function fieldOf(args: unknown[]): GetMode {
  const first = args[0]
  const raw =
    first && typeof first === 'object' && !Array.isArray(first)
      ? asRecord(first).field ?? asRecord(first).mode
      : args[1] ?? (typeof args[1] === 'string' ? args[1] : undefined)
  const mode = asText(raw).trim().toLowerCase()
  return (GET_MODES as readonly string[]).includes(mode) ? (mode as GetMode) : 'all'
}

/** 未命中时给一小份名录，模型能自己纠正 name，而不是反复猜 */
function missReceipt(store: RelayBookVars, name: unknown, goalId: string): Record<string, unknown> {
  return {
    ok: true,
    name: asText(name),
    found: false,
    goalId,
    names: store.list({ limit: 20 }).map((item) => item.name),
    hint: 'No such entry. api.relay.list() shows name / description / tags; create it with api.relay.put({ name, data }).',
  }
}

export function installRelayModule(ctx: ApiModuleContext): RelayBookVars | null {
  const relay = ctx.service<NonNullable<SandboxOptions['relay']>>('relay')
  const view = relay?.()
  if (!view) return null
  const { api, log } = ctx
  const store = new RelayBookVars({
    goalId: view.goalId,
    records: view.book,
    actor: view.actor,
    onChange: view.onChange,
  })
  const goalId = view.goalId

  wrapApi(api, 'relay.put', (args) => {
    const a = asRecord(args[0])
    try {
      const result = store.put({ name: a.name, description: a.description, tags: a.tags, data: a.data })
      const read = view.read?.()
      if (read && !read[result.record.name]) {
        return {
          ok: false,
          code: 'RELAY_NOT_PERSISTED',
          name: result.record.name,
          error:
            'The entry did not reach the store (receipt withheld). Store the payload via api.files.write under @files and keep only the path in the relay; do not assume it is available.',
        }
      }
      return {
        ok: true,
        name: result.record.name,
        created: result.created,
        revision: result.record.revision,
        chars: result.chars,
        limit: RELAY_DATA_MAX_CHARS,
        description: result.record.description,
        tags: result.record.tags,
        persisted: true,
      }
    } catch (err) {
      return failure(err)
    }
  }, log)

  wrapApi(api, 'relay.get', (args) => {
    const name = nameOf(args)
    const mode = fieldOf(args)
    try {
      if (mode === 'logs') {
        const items = store.logs(name)
        if (!items) return missReceipt(store, name, goalId)
        return { ok: true, name: asText(name), items }
      }
      if (mode === 'all') {
        const record = store.get(name)
        if (!record) return missReceipt(store, name, goalId)
        return {
          ok: true,
          name: record.name,
          found: true,
          description: record.description,
          tags: record.tags,
          data: record.data,
          revision: record.revision,
          updatedAt: record.updatedAt,
          logCount: record.logs.length,
        }
      }
      if (mode === 'meta') {
        const record = store.get(name)
        if (!record) return missReceipt(store, name, goalId)
        return {
          ok: true,
          name: record.name,
          found: true,
          description: record.description,
          tags: record.tags,
          revision: record.revision,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
          logCount: record.logs.length,
        }
      }
      const field = mode as RelayField
      const hit = store.readField(name, field)
      if (!hit) return missReceipt(store, name, goalId)
      // 单字段读取用该字段本名返回（data / description / tags），模型可以直接解构，不用记 value 这种泛名
      return {
        ok: true,
        name: hit.record.name,
        found: true,
        field,
        [field]: hit.value,
        revision: hit.record.revision,
      }
    } catch (err) {
      return failure(err)
    }
  }, log)

  wrapApi(api, 'relay.has', (args) => {
    const name = nameOf(args)
    try {
      const record = store.peek(name)
      return record
        ? { ok: true, name: record.name, found: true, revision: record.revision }
        : { ok: true, name: asText(name), found: false }
    } catch (err) {
      return failure(err)
    }
  }, log)

  wrapApi(api, 'relay.update', (args) => {
    const a = asRecord(args[0])
    try {
      const result = store.update({ name: a.name, description: a.description, tags: a.tags, data: a.data })
      return {
        ok: true,
        name: result.record.name,
        revision: result.record.revision,
        changed: result.changed,
        ...(result.changed.length ? {} : { note: 'Nothing changed: the passed fields already hold these values.' }),
      }
    } catch (err) {
      return failure(err)
    }
  }, log)

  wrapApi(api, 'relay.list', (args) => {
    const a = asRecord(args[0])
    try {
      const items = store.list({
        ...(a.tag !== undefined ? { tag: asText(a.tag) } : {}),
        ...(a.q !== undefined ? { q: asText(a.q) } : {}),
        ...(typeof a.limit === 'number' ? { limit: a.limit } : {}),
      })
      return { ok: true, total: store.names().length, limit: RELAY_LIST_LIMIT, items }
    } catch (err) {
      return failure(err)
    }
  }, log)

  wrapApi(api, 'relay.logs', (args) => {
    const a = asRecord(args[0])
    try {
      const name = a.name ?? nameOf(args)
      const items = store.logs(name, typeof a.limit === 'number' ? a.limit : undefined)
      if (!items) return missReceipt(store, name, goalId)
      return { ok: true, name: asText(name), items }
    } catch (err) {
      return failure(err)
    }
  }, log)

  wrapApi(api, 'relay.remove', (args) => {
    const name = nameOf(args)
    try {
      const removed = store.remove(name)
      return { ok: true, name: asText(name), removed }
    } catch (err) {
      return failure(err)
    }
  }, log)

  return store
}

/** Compatibility wrapper for existing callers/tests. */
export function installRelay(
  api: Record<string, unknown>,
  opts: SandboxOptions,
  log: SandboxCall[],
): RelayBookVars | null {
  return installRelayModule(legacyApiModuleContext(api, opts, log))
}