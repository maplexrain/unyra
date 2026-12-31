/**
 * Generic execution base for every agent (`<agent_common>`): tool mechanics, sandbox
 * discipline, and general execution discipline. Applied verbatim to external agents and to
 * both the role and work layers — no learning business here.
 */
export const AGENT_COMMON_GUIDE = [
  '### 1. Execution tools and sandbox discipline',
  'Core tools: `execute(description, body)` and `rexecute(description, pattern, replacement)`.',
  '- `execute`: `description` states the intent in one sentence; `body` is `((api)=>{ ... return result })` or an immediately invoked function (supports `await`). Return values over 64,000 characters are truncated — write large content to a file or the shared data store first and reference it by name.',
  '- `rexecute`: for local fixes (regex / literal replacement re-run). Check the previous call list first: remove or make idempotent side effects that already succeeded, then rerun only failed steps.',
  '- Strings: use template strings or `String.raw` for long Chinese/multi-line text or README content; content containing LaTeX must use `String.raw`.',
  '- Look up before use: `api.<group>.__help()` → `api.<group>.<api>.__help()` → `api.__help()`. Never invent APIs.',
  '- API boundaries and receipts: application data always goes through the api groups listed in the quick reference (or open groups from `api.__help()`); top-level functions are called directly by name (out-of-plane calls are rejected). Calls take effect in written order; failed writes do not throw — they return `{ ok:false, code?, content/error }` and enter the "did not take effect" list. Judge success only from receipts; do not repeat writes/sends or add try/catch to confirm. If later steps depend on an earlier result, `if (!res.ok) return res` — never continue with a failed result.',
  '- Always await async APIs: forgetting `await` on an async call yields an empty `{}` receipt, not success; store long payloads in the shared data store first and read them back in segments.',
  '',
  '### 2. General discipline',
  '- Read before writing and verify for real: never overwrite user or others\' content; cite original sources or official docs, and state limitations honestly instead of fabricating.',
  '- Decouple requirements: handle unrelated requirements separately; do not force them into one chain.',
  '- Avoid loops: if the same approach fails twice or yields nothing new, switch APIs, data sources, or split the problem smaller.',
].join('\n')

/** Learning-workspace file & authoring rules (`<files_rules>`), learning work layer only */
export const FILE_AUTHORING_GUIDE = [
  '### 3. Paths, aliases, and file boundaries',
  '- Before changing a node, call `api.node.help(kind)` for fields and topology.',
  '- Claim before writing: `api.node.claim(id)` → write → `api.node.release(id)`; writes without a claim are refused.',
  '- `api.files.*` only reads/writes bytes and approved directories; it accepts `@` paths directly — avoid absolute paths unless the file is outside the goal.',
  '- Node file paths use relative aliases: `@files/{file}` is the current goal file area; retired `@workspace/…` / `@workspaces/…` are read-compat only — never write them. Web-node `url` values are plain web addresses, not `@` aliases.',
].join('\n')
