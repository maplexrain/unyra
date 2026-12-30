/**
 * Learning product policy module.
 *
 * This file owns all copy and behavior that used to live in the execute kernel but belongs to
 * the learning product: foreground (role) capability restrictions, the learning-specific tool
 * description/parameter docs, and node-object folding for receipts. The generic kernel only
 * aggregates these hooks; a different business pack can supply its own (or none).
 */
import type { AgentToolResult } from '../types'
import type { ExecuteApiModule } from '../sandbox/core/contract'
import { foldNodes } from '../sandbox/fold'

const DESCRIPTION_FIELD = {
  type: 'object' as const,
  description: 'What this code does (one sentence for humans; also shown in the UI)',
}

const EXECUTE_PARAMETERS = {
  type: 'object',
  properties: {
    description: DESCRIPTION_FIELD,
    body: {
      type: 'string',
      description:
        'Source of an anonymous function, in the form ((api)=>{ ... return result }), or ((api)=>{...})() may also be used. await is allowed; ' +
        'TypeScript may be written directly (type annotations, interfaces, generics are fine; no type checking); ' +
        'the return value is sent back to you (truncated beyond 64,000 characters). ' +
        'Write failures do not throw: they return { ok:false, content:"which step failed and how to fix it" } and are summarized in the "did not take effect" list at the very front of the result — judge success by that list, do not use try/catch, and do not add extra read calls to confirm. ' +
        'Look up before use: every group and every api has __help() — await api.<group>.__help() for apis in that group, ' +
        'await api.<group>.<api>.__help() for parameters, returns, and examples; before touching nodes, call api.node.help(kind) for that type\'s fields and linking rules, ' +
        'then const v = await api.node.get(uuid) to see its data and neighbors — fields differ by type; never write from memory. ' +
        'Application data always goes through the matching api group (nodes & content = api.node.*, exam grading = api.exam.* …); ' +
        'api.files.* is only for @files/ and external files; touching app data is rejected with a hint to the right group. ' +
        'Use api.log(...) for debugging; output returns with the result. ' +
        'The sandbox has no window / document / fetch.',
    },
  },
  required: ['description', 'body'],
  additionalProperties: false,
}

const SUB_BODY_PREFIX =
  'Source of an anonymous function, in the form ((api)=>{ ... return result }), or ((api)=>{...})(). await is allowed; ' +
  'the return value is sent back to you (truncated beyond 64,000 characters). api contains (only these are open in this session):\n'
const SUB_BODY_SUFFIX =
  '\nWrite failures do not throw: they return { ok:false, content:"which step failed and how to fix it" }, ' +
  'and are summarized in the "did not take effect" list at the front of the result — judge success by that list, do not use try/catch, and do not add extra read calls to confirm. ' +
  'Use api.log(...) for debugging; output returns with the result. The sandbox has no window / document / fetch.'

function executeParameters(apiBrief?: string): Record<string, unknown> {
  if (!apiBrief) return EXECUTE_PARAMETERS
  return {
    ...EXECUTE_PARAMETERS,
    properties: {
      description: DESCRIPTION_FIELD,
      body: { type: 'string', description: SUB_BODY_PREFIX + apiBrief + SUB_BODY_SUFFIX },
    },
  }
}

function foregroundRestrictionOf(name: string): AgentToolResult | null {
  if (name === 'ask') {
    return {
      ok: false,
      content:
        'FOREGROUND_RESTRICTED: the foreground layer (role) has no api.ask. When the user must decide or supply information, dispatch a work to ask: ' +
        'work.send({ id, refMessageIds: [message id], text: "Use api.ask to confirm with the user: <question>" }); ' +
        'when no user answer is needed, send the conclusion directly with chat.send.',
    }
  }
  if (name.startsWith('node.')) {
    const method = name.slice('node.'.length)
    if (method !== 'list' && method !== 'get' && method !== 'search') {
      return {
        ok: false,
        content:
          'FOREGROUND_RESTRICTED: the foreground layer can only read nodes (api.node.list / api.node.get / api.node.search). ' +
          'Changing structure, editing bodies, or deleting nodes must be dispatched to a work: work.send({ id, refMessageIds: [id of user\'s original message], text: "Make <change> on <node>" }).',
      }
    }
  }
  return null
}

export const learningPolicyModule: ExecuteApiModule = {
  id: 'learning.policy',
  requires: 'goal',
  install: () => {},
  restrictForeground(name, runtime) {
    if (!runtime.foreground) return null
    return foregroundRestrictionOf(name)
  },
  foldResult(value) {
    return foldNodes(value)
  },
  toolPresentation({ apiBrief }) {
    return {
      description: apiBrief
        ? 'Execute JS/TS to complete a task: apis are open per this session\'s authorization (see parameter docs for full signatures, or query live with api.<group>.__help()). ' +
          'Finish multi-step, batch, branching, or looping work in one code run; do not write intermediate results into the conversation; ' +
          'store large intermediate data via await api.relay.put (goal-level, name-keyed, with description/tags/logs) or api.files.write(\'@files/tmp/...\'), bringing back only conclusions; api.relay.get must also be awaited before reading .data. ' +
          'If execution errors or needs local fixes, call the companion rexecute tool for local regex replacement retries instead of resending long code.'
        : 'Execute JS/TS to operate on learning data — core execution tool. Read/write nodes and content through the node universe: ' +
          'api.node.list() lists the whole graph (with uuid) → const n = await api.node.get(uuid) → api.node.help(n.kind) for that node type\'s fields and general link rules (dynamic — never write from memory) → ' +
          'api.node.update(uuid, { data }) writes back, api.node.link(a, b) links nodes (any types can link; each node has at most 1 upstream, unlimited downstream). ' +
          'Also: exam grading and explanations (api.exam.*), task list (api.task.*), human collaboration and UI operation groups. ' +
          'Finish multi-step, batch, branching, or looping work in one code run; do not write intermediate results into the conversation. ' +
          'Every group and api has __help(): look up before use. Application data does not go through api.files.* — it is only for the goal files area (@files) and external files. ' +
          'If execution errors or needs local fixes, call the companion rexecute tool for local regex replacement retries instead of resending long code.',
      parameters: executeParameters(apiBrief),
    }
  },
}
