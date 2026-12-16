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
          ? 'Call one with method.call(name, ...args); super document scripts call them the same way.'
          : 'This goal has no functions yet. Create one with method.create({ name, code }).',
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
          (r.updated ? 'Updated function "' + r.name + '"' : 'Created function "' + r.name + '"') +
          '. It only receives the parameters you declared after api: ' +
          sig.callWith +
          '; you do not need (and must not) pass api manually.',
      }
    },

    remove: (name) => {
      const s = store0()
      if (!findMethod(s, goal(), name)) {
        const items = listMethods(s, goal()).map((x) => x.name).join(', ')
        return { error: 'No function named "' + name + '". ' + (items ? 'Existing: ' + items : 'This goal has no functions yet.') }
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
