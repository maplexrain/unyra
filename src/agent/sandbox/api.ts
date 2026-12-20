/**
 * What this file owns: the **facade for every api callable in the sandbox**. buildApi assembles
 * the host capabilities on SandboxOptions into one api: each capability group's implementation
 * is split by group in the same directory's api/*.ts (learn / web / browser / host / see / ui /
 * files / process / pathList); this file only does three things —
 * 1) create the temp-variable store tmp and register tmp.* (the tmp instance returns with buildApi,
 *    registration stays here);
 * 2) call each group's install* in the pre-split order (call order = registration order);
 * 3) the closing node universe: registerV4NodeApi (**flat value channel**: receipt is pure JSON,
 *    no object facade wrapped) and api.help/__help.
 * Every api reads opts only on call, holding no snapshot.
 */
import { TMP_VALUE_MAX_CHARS, TmpVars, type TmpInfo } from '../../lib/tmpStore'
import { MAX_RESULT_CHARS } from './limits'
import { asRecord, asText } from './refs'
import { renderRootHelp } from './apiRegistry'
import { visibleGroupKeys } from './apiNames'
import { registerV4NodeApi } from './api/node'
import { wrapApi, imagesOf } from './wrap'
import type { SandboxCall, SandboxOptions } from './types'
import { installLearn } from './api/learn'
import { installAgent } from './api/agent'
import { installAgentAdmin } from './api/agentAdmin'
import { installWeb } from './api/web'
import { installBrowser } from './api/browser'
import { installHost } from './api/host'
import { installSee } from './api/see'
import { installUi } from './api/ui'
import { installRoleWork } from './api/roleWork'
import { installSetting } from './api/setting'
import { installAgentSchedule } from './api/agentSchedule'
import { installFiles } from './api/files'
import { installProcess } from './api/process'
import { installPathList } from './api/pathList'
import { installMcp } from './api/mcp'
import { installClassroom } from './api/classroom'
import { installDesign } from './api/design'
import { installFileSpec } from './api/fileSpec'

/** Trim the result to the cap: better to give the model a truncated segment than have it bounced back by 413 */
export function clip(text: string, limit = MAX_RESULT_CHARS): string {
  if (text.length <= limit) return text
  return (
    text.slice(0, limit) +
    '\n…(result too long, truncated: ' +
    text.length +
    ' chars total, per-call limit ' +
    limit +
    '; not persisted — narrow your query or read in chunks)'
  )
}

/* ---------- sandbox api ---------- */

interface BuiltApi {
  api: Record<string, unknown>
  tmp: TmpVars | null
}

export { imagesOf }

/**
 * Assemble the api available for one orchestration.
 *
 * All addressed by path (see the SandboxOptions note): a resolution failure does not throw, but
 * returns "not found + candidate list" as a normal value — the model reads it and can fix it
 * itself; throwing only yields a stack sentence.
 */
export function buildApi(opts: SandboxOptions, log: SandboxCall[] = []): BuiltApi {
  const api: Record<string, unknown> = {}
  const tmpView = opts.tmp?.()
  const tmp = tmpView ? new TmpVars(tmpView) : null

  // Each capability group's implementation is split in api/*.ts in this directory; the call order below is the registration order (line-for-line as before the split)

  if (tmp) {
    // Local alias: what the few closures below need is the "definitely non-null" copy
    const store = tmp
    wrapApi(api, 'tmp.set', (args) => {
      const a = asRecord(args[0])
      const key = asText(a.key)
      const ttl = typeof a.ttlMs === 'number' ? a.ttlMs : undefined
      let result: { chars: number; remainingMs: number | null }
      try {
        result = store.set(key, a.value, ttl)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'tmp.set failed'
        return {
          ok: false,
          code: message.includes('太大') ? 'TMP_VALUE_TOO_LARGE' : 'TMP_SET_FAILED',
          key,
          limit: TMP_VALUE_MAX_CHARS,
          error: `${message}. Store large payloads via api.files.write under @workspace and keep only the path in tmp.`,
        }
      }
      if (tmpView?.read && !tmpView.read()[key]) {
        return {
          ok: false,
          code: 'TMP_NOT_PERSISTED',
          key,
          limit: TMP_VALUE_MAX_CHARS,
          error: `tmp.set for "${key}" did not reach the store (receipt withheld). Store the payload via api.files.write under @workspace and keep only the path in tmp; do not assume the value is available.`,
        }
      }
      return { ok: true, persisted: true, key, remainingMs: result.remainingMs, chars: result.chars, limit: TMP_VALUE_MAX_CHARS }
    }, log)
    wrapApi(api, 'tmp.get', (args) => {
      const key = asText(args[0])
      const hit = store.lookup(key)
      return hit.found ? { key, found: true, value: hit.value } : { key, found: false, reason: hit.reason }
    }, log)
    wrapApi(api, 'tmp.has', (args) => ({ key: asText(args[0]), found: store.has(asText(args[0])) }), log)
    wrapApi(api, 'tmp.del', (args) => ({ key: asText(args[0]), deleted: store.del(asText(args[0])) }), log)
    wrapApi(api, 'tmp.list', (): { items: TmpInfo[] } => ({ items: store.list() }), log)
    wrapApi(api, 'tmp.clear', () => ({ removed: store.clear() }), log)
  }

  installAgent(api, opts, log)
  installAgentAdmin(api, opts, log)

  // Learning-orchestration domain: exam / memory / schedule / method / wf / code / workspace / compact / delivery
  installLearn(api, opts, log)
  // Network domain: fetch / web.fetch / web.search (the batch ≤5 + maxChars sensitive rule is in api/web.ts)
  installWeb(api, opts, log)
  // Agent browser tab domain: browser.*
  installBrowser(api, opts, log)
  // Host interaction domain: userInfo / wait / ask / tiktok
  installHost(api, opts, log)
  // Vision input domain: see
  installSee(api, opts, log)
  // Page-feedback domain: ui.* (docRef / nodeRef moved into api/ui.ts with the group)
  installUi(api, opts, log)
  // role-work: the role's work.* / chat.*, the work's host.*
  installRoleWork(api, opts, log)
  // Setting module center: setting.list / setting.search / setting.set (role + work)
  installSetting(api, opts, log)
  // Scheduled starts: agentSchedule.list / create / cancel (role layer ONLY — opts.agentSchedule is not set on work)
  installAgentSchedule(api, opts, log)
  // Real filesystem domain: files.* (the path mapping and chat.json hard block sensitive rules are in api/files.ts)
  installFiles(api, opts, log)

  // Top-level path roster: api.pathlist() (list of app-related paths, common prefix folded to save tokens)
  installPathList(api, opts, log)

  // Self-describing api.help(): synonymous with api.__help() (rendered by the registry, no second group list copied here).
  // List only groups **actually open** in this session: groups not mounted or blocked by apiAllow do not appear in the overview.
  wrapApi(api, 'help', () => {
    return { ok: true, help: renderRootHelp(visibleGroupKeys(api, opts.apiAllow)) }
  }, log)

  // Controlled-process domain: process.* (does not go through opts; asks the native bridge directly)
  installProcess(api, log)
  // MCP client domain: mcp.* (server config fetched on demand from opts.mcp(); connection reused in the main process)
  installMcp(api, opts, log)
  // Classroom domain: schema / verbs / components / animations / register* / check
  installClassroom(api, opts, log)
  // Document design domain: component.list / component.get / component.register / component.update / component.delete
  installDesign(api, opts, log)
  // File-content generation spec library: fileSpec.list (list) / get (detailed schema) / validate (post-write self-check, work layer)
  installFileSpec(api, opts, log)

  /*
   * Node universe (api.node): 11 flat value channels (list / search / get / create / update /
   * delete / link / unlink / groupAdd / groupRemove / help). All land on learn/v4 operators (see
   * the host in sandbox/api/node and learn/v4/bridge). Placed last: no dependency on other groups;
   * position only affects call-order logging.
   */
  registerV4NodeApi(api, opts.nodes, log)

  // Root help: overview of top-level functions and each group. The real sandbox mounts it again via sandboxRuntime (synchronous, no host round-trip).
  // Filtered by "actually open" here too, keeping the same criterion.
  ;(api as unknown as { __help: () => string }).__help = () => renderRootHelp(visibleGroupKeys(api, opts.apiAllow))

  return { api, tmp }
}
