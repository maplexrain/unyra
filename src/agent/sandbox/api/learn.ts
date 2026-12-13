/**
 * 这个文件负责什么：学习编排域的 api 装配（exam / memory / schedule / method / wf /
 * code / compact / delivery）——出题作答、长期与工作记忆、日程提醒、
 * 方法库、工作流、代码块产物、工作区目录、上下文压缩与交付账。
 * 能力本体都在宿主的 learn/* 与 agent/delivery 上，这里只做参数整形与注册。
 */
import { runMethodEntry } from '../../../learn/methods'
import { asExamPayload, asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import type { SandboxCall, SandboxOptions } from '../types'

/** 学习编排域：exam / memory / schedule / method / wf / task / code / compact / delivery */
export function installLearn(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  if (opts.exam) {
    const exam = opts.exam
    // 出题走 exam.create：在目标 files 下落 .exam.xml 并复用画布空壳；
    // 其余 exam.* 管作答侧：读卷、判分、讲解与删卷。
    wrapApi(api, 'exam.create', (args) => exam.create(asExamPayload(args[0])), log)
    wrapApi(api, 'exam.read', (args) => {
      const raw = args[0]
      if (typeof raw === 'string') return exam.read(raw.trim() || undefined)
      const q = asRecord(raw)
      return exam.read(
        Object.keys(q).length
          ? {
              ...(typeof q.attemptId === 'string' && q.attemptId.trim() ? { attemptId: q.attemptId.trim() } : {}),
              ...(typeof q.offset === 'number' ? { offset: q.offset } : {}),
              ...(typeof q.limit === 'number' ? { limit: q.limit } : {}),
            }
          : undefined,
      )
    }, log)
    wrapApi(api, 'exam.grade', (args) => exam.grade(asRecord(args[0])), log)
    wrapApi(api, 'exam.rotateSheet', (args) => exam.rotateSheet(asRecord(args[0])), log)
    wrapApi(api, 'exam.previewCrop', (args) => exam.previewCrop(asRecord(args[0])), log)
    wrapApi(api, 'exam.cropAnswer', (args) => exam.cropAnswer(asRecord(args[0])), log)
    wrapApi(api, 'exam.explain', (args) => exam.explain(asRecord(args[0])), log)
    wrapApi(api, 'exam.delete', (args) => exam.remove(asRecord(args[0])), log)
  }

  if (opts.memory) {
    const memory = opts.memory
    wrapApi(api, 'memory.list', (args) => memory.list(args.length && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : undefined), log)
    wrapApi(api, 'memory.get', (args) => memory.get(asText(args[0]).trim()), log)
    wrapApi(api, 'memory.create', (args) => memory.create(asRecord(args[0])), log)
    // 更新是 (uuid, patch)：两个位置参数，不合并成一个对象——uuid 是身份，patch 是内容
    wrapApi(api, 'memory.update', (args) => memory.update(asText(args[0]).trim(), asRecord(args[1])), log)
    // 删除带可选 { confirm }：长期记忆要它，工作记忆不需要（见 learn/memory）
    wrapApi(api, 'memory.delete', (args) => memory.remove(asText(args[0]).trim(), args[1] && typeof args[1] === 'object' ? (args[1] as Record<string, unknown>) : undefined), log)
    /**
     * 一页纸（开场先看它）：本目标记忆里最近的几条摘要拼成一页，省掉 list + 逐条 get 两步。
     * 画像、路线这类跨轮不变的东西，本就该在动手前先领一页。
     */
    wrapApi(api, 'memory.context', async (args) => {
      const q = args[0] && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : {}
      const scope = q.scope === 'long' ? 'long' : 'work'
      const maxChars = typeof q.maxChars === 'number' ? Math.max(200, Math.min(q.maxChars, 4000)) : 600
      const listed = await Promise.resolve(memory.list({ type: scope }))
      const rawItems = (listed as { items?: unknown })?.items
      const items: unknown[] = Array.isArray(rawItems) ? rawItems : Array.isArray(listed) ? (listed as unknown[]) : []
      const picked = items.slice(0, 3)
      const parts: string[] = []
      for (const it of picked) {
        const uuid = typeof (it as { uuid?: unknown })?.uuid === 'string' ? (it as { uuid: string }).uuid : typeof it === 'string' ? it : ''
        if (!uuid) continue
        const full = (await Promise.resolve(memory.get(uuid))) as { title?: unknown; content?: unknown; error?: unknown } | null
        if (!full || typeof full.error !== 'undefined') continue
        const title = typeof full.title === 'string' ? full.title : ''
        const content = typeof full.content === 'string' ? full.content.trim() : ''
        if (content) parts.push('## ' + title + '\n' + content)
      }
      let text = parts.join('\n\n')
      if (text.length > maxChars) text = text.slice(0, maxChars) + '\n…（已截断，全文用 memory.get(uuid) 取）'
      return { ok: true, scope, count: parts.length, text }
    }, log)
  }

  // 日程：给用户排提醒（见 learn/schedule）。响铃与「确认」在宿主，agent 只写这张表
  if (opts.schedule) {
    const schedule = opts.schedule
    wrapApi(api, 'schedule.list', (args) => schedule.list(args.length && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : undefined), log)
    wrapApi(api, 'schedule.create', (args) => schedule.create(asRecord(args[0])), log)
    // 修改是 (id, patch)：与 memory.update 同一套位置参数写法
    wrapApi(api, 'schedule.update', (args) => schedule.update(asText(args[0]).trim(), asRecord(args[1])), log)
    wrapApi(api, 'schedule.complete', (args) => schedule.complete(asText(args[0]).trim()), log)
    wrapApi(api, 'schedule.remove', (args) => schedule.remove(asText(args[0]).trim()), log)
  }

  if (opts.methods) {
    const m = opts.methods
    wrapApi(api, 'method.list', () => m.list(), log)
    wrapApi(api, 'method.create', (args) => m.create(asRecord(args[0])), log)
    wrapApi(api, 'method.delete', (args) => m.remove(asText(args[0]).trim()), log)
    wrapApi(api, 'method.call', async (args) => {
      const name = asText(args[0]).trim()
      const entry = m.find(name)
      if (!entry) {
        const names = m.list() as { items?: Array<{ name: string }> }
        const have = names.items?.map((x) => x.name).join('、') ?? ''
        return {
          error:
            '没有叫「' + name + '」的函数。' +
            (have ? '现有的：' + have + '。' : '这个目标还一个函数都没有（method.create 先建一个）。'),
        }
      }
      /**
       * 执行与超级文档共用同一条通道：runMethodEntry 会 await 异步函数，并把
       * 「返回了 api / 函数」这类不可结构化克隆的值折成人话——否则 Worker 回包
       * 会在 postMessage 上炸掉整批 execute，函数却已经存进去了。
       */
      try {
        return await runMethodEntry(entry, api, args.slice(1))
      } catch (err) {
        return { error: '「' + entry.name + '」执行失败：' + (err instanceof Error ? err.message : String(err)) }
      }
    }, log)
  }

  if (opts.workflow) {
    const wf = opts.workflow
    wrapApi(api, 'workflow.list', () => ({ ok: true, workflows: wf.list() }), log)
    wrapApi(api, 'workflow.get', (args) => {
      const id = asText(args[0]).trim()
      if (!id) return { ok: false, error: 'workflow.get 需要工作流 id，例如 workflow.get("learning-path")' }
      const def = wf.get(id)
      return def ? { ok: true, workflow: def } : { ok: false, error: '没有注册工作流「' + id + '」' }
    }, log)
  }

  if (opts.task) {
    const task = opts.task
    wrapApi(api, 'task.create', (args) => task.create(args[0] && typeof args[0] === 'object' ? (args[0] as never) : undefined), log)
    wrapApi(api, 'task.list', () => task.list(), log)
    wrapApi(api, 'task.add', (args) => task.add(args[0] as never), log)
    wrapApi(api, 'task.delete', (args) => task.delete(Number(args[0])), log)
    wrapApi(api, 'task.update', (args) => task.update(args[0] as never), log)
    wrapApi(api, 'task.submit', (args) => task.submit(args[0] && typeof args[0] === 'object' ? (args[0] as never) : undefined), log)
  }

  // 上下文压缩：摘要由 agent 自己写（见 learn/compact）
  if (opts.compact) {
    const compactOps = opts.compact
    wrapApi(api, 'compact', (args) => compactOps.write(asRecord(args[0])), log)
  }
  // 这一轮的交付账（文件变动 / 参考引证）：宿主收在本轮消息上，见 agent/delivery
  if (opts.delivery) {
    const delivery = opts.delivery
    wrapApi(api, 'delivery.submit', (args) => delivery.submit(asRecord(args[0])), log)
  }
}
