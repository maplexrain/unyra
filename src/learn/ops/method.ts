/**
 * Host implementation for the goal-level persistence function group (method.*) ops (see
 * learn/methods).
 *
 * Split out of learn/agentOps (see docs/refactor-plan.md 3.5); owns only the method.* group.
 */

import type { MethodOps } from '../../agent/tools'
import type { AgentOpsDeps } from './deps'
import { findMethod, listMethods, methodSignature, removeMethod, upsertMethod } from '../methods'

/**
 * Host implementation for the goal-level persistence functions (method.*) (see
 * learn/methods).
 *
 * find returns source only, does not execute: execution happens in agent/tools's
 * method.call — only there can it obtain the "api for this orchestration" injected into
 * the function. The superdoc bridge goes through runMethodEntry + the resident api
 * (buildStandaloneApi); semantics are the same.
 */
export function createMethodOps(deps: AgentOpsDeps): MethodOps {
  const store0 = () => deps.getLatest()
  const goal = () => deps.goalId()

  return {
    list: () => {
      const items = listMethods(store0(), goal())
      return {
        count: items.length,
        items,
        note: items.length
          ? 'method.call(name, ...args) 执行一个；超级文档的脚本也是这样调它们。'
          : '这个目标还一个函数都没有。method.create({ name, code }) 建一个。',
      }
    },

    create: (input) => {
      const r = upsertMethod(store0(), goal(), input, Date.now())
      if (!r.ok) return { error: r.error }
      deps.set(r.store)
      const sig = methodSignature(r.name, String(input.code ?? ''))
      return {
        ok: true,
        id: r.name,
        name: r.name,
        ...(r.updated ? { updated: true } : { created: true }),
        apiInjected: sig.apiInjected,
        parameters: sig.parameters,
        callWith: sig.callWith,
        note:
          (r.updated ? '已覆盖更新函数「' + r.name + '」' : '已创建函数「' + r.name + '」') +
          '。它只收到 api 之外你声明的参数：' +
          sig.callWith +
          '；不需要、也不能再手动传 api。',
      }
    },

    remove: (name) => {
      const s = store0()
      if (!findMethod(s, goal(), name)) {
        const items = listMethods(s, goal()).map((x) => x.name).join('、')
        return { error: '没有叫「' + name + '」的函数。' + (items ? '现有的：' + items : '这个目标还一个函数都没有。') }
      }
      deps.set(removeMethod(s, goal(), name))
      return { ok: true, deleted: name }
    },

    find: (name) => {
      const m = findMethod(store0(), goal(), name)
      return m ? { name: m.name, code: m.code } : null
    },
  }
}
