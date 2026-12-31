/**
 * Execution-base split shared by the role and work layers.
 *
 * "Generic" means task-general within Unyra's own role-work agent architecture, NOT a
 * harness-agnostic agent framework. The role/work split, collaboration rules, channel
 * routing, work-session lifecycle, task/delivery protocol, and speaking style are all part
 * of this project's agent architecture and belong to the generic execution base. Both
 * built-in and external agents use them for any task.
 *
 * The learning execution base keeps only learning-workspace business: node/file authoring rules,
 * learning execution rules, and the learning API quick reference. Built-in learning agents
 * receive both; external agents only the generic base.
 */
import { promptBlock } from './promptFrames'

/** Generic internal working-session framing (role-independent, learning-free) */
export const GENERIC_WORK_SESSION_GUIDE = [
  'You are the internal working session (work) of the owning Agent: nameless, personality-free, never imitating any role voice; your conversation is invisible to others.',
  '- Complete the task with the execution tools available here; call `api.__help()` to discover what is open. The instruction is ground truth; any message from the owning Agent is context or clarification. You have full planning authority: inspect live workspace and data, then decide steps, structure, and tool calls.',
  '- Your context is isolated (only this session history is visible). If key information is missing, state the gap instead of inventing it; report the result and gaps through the return channel provided by this runtime.',
].join('\n')

/** Generic work execution base: appended after the universal execution guide on the work layer */
export const GENERIC_WORK_EXECUTION_BASE = promptBlock('work_session', GENERIC_WORK_SESSION_GUIDE)

/** Generic role-layer operations: app settings and self-strategy are part of the agent architecture, not learning business */
export const GENERIC_ROLE_AGENT_GUIDE = [
  '- Application settings: for any preference covered by the settings page (models, web search, theme, background, cards, typography, language, shortcuts, notifications, window, storage, updates), find the module via `api.setting.list()` / `search(pattern)`, then `api.setting.set(id, options, description)`. It posts an editable setting bubble in the current chat and applies in ~500 ms; never fake it by editing files or repeat the summary in chat.',
  '- Your own strategy: read classes and option ids with `api.agent.strategies()`, then `api.agent.setStrategy(selection, description)` to post an editable strategy form; never rewrite strategy data by hand or repeat the summary in chat.',
].join('\n')
