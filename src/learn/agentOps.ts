/**
 * Host implementation for the sandbox API: it lands the 'document / node / description'
 * actions on the learn store.
 *
 * It lives in its own module (instead of inside useAgent) for two reasons:
 * 1. It is pure store logic, unrelated to React; extracting it lets Node-only tests cover
 *    it (see the probe-style scripts/agent-ops.test.ts);
 * 2. useAgent is already long; keeping 'how a turn runs' separate from 'how each API
 *    lands on the data' is easier to read.
 *
 * Every read fetches deps.getLatest() fresh: within one orchestration the model may call
 * the API several times in a row, and each call must see the previous result; a stale
 * snapshot leads to writes that go nowhere.
 *
 * Responsibilities are split under learn/ops/ (see docs/refactor-plan.md 3.5); this file
 * is now just a barrel that re-exports the original public symbols verbatim, so callers'
 * imports need no change.
 */
export { clipText } from './ops/text'
export type { AgentOpsDeps, AgentOps, UserInfoIo } from './ops/deps'
export { makeExamTool } from './ops/exam'
export { createAgentOps } from './ops/assemble'
