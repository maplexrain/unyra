/**
 * Usage notes and cross-group sandbox discipline for the execute tool — **split by block**
 * (used by agentSharedPrefix to assemble the common prefix).
 *
 * Discipline:
 * 1. Only **execution discipline common to all voices** goes here; each group's API
 *    signatures, one-line purpose, and counterintuitive boundaries are generated from
 *    the registry by apiRegistry.renderCompactApiGroupBlocks() (signatures and
 *    implementation never drift from the same source); full parameters, returns, and
 *    runnable examples are looked up on demand via api.<group>.<api>.__help()
 *    (buildSandboxHelp is pre-rendered into the Worker, so lookup costs nothing).
 * 2. Strictly ordered immutability-first, as the foundation of prefix caching.
 * 3. The five blocks are **byte-identical** across the four execution voices' system
 *    prompts (common prefix P0, see agentSharedPrefix) — changing any block changes all
 *    four prompts' prefix at once.
 */

/** Mechanism notes for execute / rexecute (including long-form writing rules and no-echo of large text) */
export const EXECUTE_BASE_GUIDE = `The core execution tools are execute(description, body) and rexecute(description, pattern, replacement):
- execute runs a JS/TS anonymous function body and returns the result (truncated past 64,000 characters).
- rexecute reruns the previous execution with a regex / literal replacement; prefer it for local fixes. Before re-running, check the call list from the previous receipt: remove or make idempotent side effects that already succeeded (file writes, messages, state changes), and only rerun failed steps to avoid duplicate side effects.
- description is one plain sentence; body is ((api)=>{ ... return result }) or an immediately invoked function of the same shape; await is available.
- Use template strings or String.raw for long Chinese text / multi-line content / README; body text containing LaTeX must use String.raw; never build lines from quoted arrays.
- Never return large blocks of body text or complete source code; write them to @files or api.relay first, then reference them by line number.`

/** Look up before use (help level 3 + node-type help + smoke call) */
export const SEEK_HELP_GUIDE = `Look up before use
- The quick reference only gives signatures and a one-line purpose; when unsure about parameters, return values, or examples, check: api.<group>.__help() → api.<group>.<api>.__help() → api.__help().
- Nodes have 14 flat channels: before reading content with api.node.get, call api.node.help(kind) to inspect that kind's fields and topology (allowed child kinds and parent limits are documented there); search nodes with api.node.search(regex) across title / body / tags; use groupAdd / groupRemove to collect same-parent siblings into a group node without changing their parentId; node.link(parent, groupId) attaches all members to that parent together.
- Claim before writing a node: \`api.node.claim(id)\` → write → \`api.node.release(id)\`. A claim is exclusive: while another agent holds it, reads and writes are refused with \`NODE_CLAIMED\` and the holder's name; ask that agent in private chat instead of retrying. System buttons (canvas "generate content", concept child doc, outline/classroom/superdoc dispatch) pre-claim with \`claimMode:"system"\` for the dispatched agent, so write directly and do not claim those nodes again — but you must still release them when the write finishes.
- Never invent api names or parameters; if unsure, make a tiny smoke-test call first so one bad argument does not abort the whole batch.`

/**
 * Application data always goes through api groups (the same section verbatim for the four
 * execution voices): only the gatekeeping rule of 'refuse outside the plane' is stated
 * here — which groups each voice may touch follows the cheat sheet (rendered per actual
 * held plane, see agentSharedPrefix's apiDocKeysFor); ownership details of the data
 * domain live in each group's doc.
 */
export const APP_DATA_GUIDE = `Application data always goes through api groups
- The groups and top-level functions listed in the quick reference are the entire capability surface; top-level functions are called directly by name; out-of-plane calls are rejected with a receipt listing the groups open in this session.
- files.* only reads/writes bytes and approved directories — it is not an entry point for application data; use the corresponding data group for application data.`

/**
 * Invocation form and sandbox discipline (failure checklist / rexecute retry / read
 * before write) — only content true across voices. Path addressing (node view) is
 * rendered per voice holding the api.node group, alongside the cheat sheet (see
 * agentSharedPrefix).
 */
export const SANDBOX_DISCIPLINE_GUIDE = `Call form and sandbox discipline
- The outer function may use await; multiple api calls take effect in written order.
- Every api returns a receipt: success is data or { ok:true, ... }; failed writes do not throw — they return { ok:false, content/error } and enter the "did not take effect" list. Judge success from the receipt and that list first; missing extra fields do not mean a call was not executed, so do not repeat writes / sends, and do not use try/catch or extra reads to confirm.
- Read before modifying existing content; never overwrite content the learner already wrote. If unsure, explain honestly; never fabricate.
- Before calling a third-party API, protocol, or SDK, read the official documentation; if you cannot verify it, say so honestly or hand it to a role with that capability.`

/**
 * Proactive information fetch (memory / skill / mcp lookup): memory belongs to each
 * Agent entity; skill / mcp remain in the tutor capability plane only.
 */
export const PROACTIVE_SEEK_GUIDE = `Fetch information proactively (do not wait to be reminded)
- On a new topic, a new goal, or when the user mentions "earlier / last time / we agreed" → check api.memory.context / list for related memories before answering; record important agreements, user preferences, and milestones proactively with api.memory.create / update without waiting to be asked.
- When built-in capabilities are not enough, first call api.help() to see the groups actually available, then use api.web.search / api.fetch to look up external material; do not improvise from vague impressions.
- Before saying "I cannot do this / I do not have this capability", you must check twice: memory (have you learned or recorded this before?) and api.help() (which groups actually exist in this sandbox?) — only when both come up empty may you say you cannot do it.`