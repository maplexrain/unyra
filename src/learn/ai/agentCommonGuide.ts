/**
 * Shared base for role and work (`<agent_common>`) in one copy: tool execution, sandbox
 * discipline, general discipline.
 *
 * Boundary after the 2026-12-02 second pass: speaking style (tone / `---` expansion) was
 * moved to the role-side `<speaking_style>` — work does not speak externally, so putting
 * it here only makes the two layers' wording fight each other.
 *
 * Kept here only: execution mechanics and constraints true for every agent — no identity,
 * no domain API, no channel routing. This segment is therefore applied verbatim to external
 * custom agents (see agentSharedPrefix's ALL_AGENTS_COMMON_PREFIX).
 */
export const AGENT_COMMON_GUIDE = [
  '### 1. Execution tools and sandbox discipline',
  'Core tools: `execute(description, body)` and `rexecute(description, pattern, replacement)`.',
  '- `execute`: `description` states the intent in one sentence; `body` is `((api)=>{ ... return result })` or an immediately invoked function of the same shape (supports `await`). Return values over 64,000 characters are truncated — write large content or source code to `api.relay` first (work layers may also write to the workspace), then reference it by name.',
  '- `rexecute`: prefer it for local fixes (regex / literal replacement re-run). Before re-running, always check the call list from the previous receipt: remove or make idempotent side effects that already succeeded (file writes, messages, state changes), and only rerun the failed steps.',
  '- String rules: use template strings or `String.raw` for long Chinese text, multi-line text, or README content; any content containing LaTeX must use `String.raw` — never build lines from quoted arrays.',
  '- Look up before use: when unsure about parameters or return values, check `api.<group>.__help()` → `api.<group>.<api>.__help()` → `api.__help()`. Never invent APIs; if unsure, make a tiny smoke-test call first.',
  '- API boundaries and receipts: application data always goes through the api groups listed in the quick reference; top-level functions are called directly by name (out-of-plane calls are rejected; the receipt lists the open groups). Calls take effect in written order; failed writes do not throw — they return `{ ok:false, code?, content/error }` and enter the "did not take effect" list. Judge success only from the receipt and that list; missing extra fields do not mean a call was not executed, so do not repeat writes/sends or use `try/catch` or extra reads to confirm. If later steps depend on an earlier return value, check `if (!res.ok) return res` and exit early; never continue with a failed result.',
  '- Application settings: for any preference covered by the regular settings page (models, web search, theme, background, cards, typography, language, shortcuts, notifications, window, storage, updates), look up the module via `api.setting.list()` or `api.setting.search(pattern)`, then call `api.setting.set(id, options, description)`. It appears as an editable setting bubble in the current chat and applies in ~500 ms (the call resolves after it takes effect); do not fake it by editing files and do not repeat the same summary in chat.',
  '- Your own strategy: an agent may adjust its own role/work strategy with `api.agent.strategies()` (read classes and option ids first) then `api.agent.setStrategy(selection, description)`. The call posts an editable strategy form into the current chat and applies after ~500 ms; never rewrite strategy data by hand or repeat the summary in chat.',
  '',
  '### 2. General discipline',
  '- Read before writing and verify for real: read existing content before modifying it; never overwrite content the learner already wrote. Before citing external conclusions or calling a third-party API/SDK, read the original source or official documentation; if you cannot verify it, say so honestly or hand it to a role that can — never hand-wave with "it is said" or fabricate.',
  '- Formula delimiters: any math formula — including short formulas in body text, headings, table cells, component slots, Quiz stems/answers, and chat replies — must be wrapped in `$...$` (inline) or `$$...$$` (display, on its own line). Never write bare LaTeX, bare variable expressions, or Unicode approximations (such as x², √2, α, π).',
  '- Decouple requirements: handle requirements unrelated to the current task separately or state so honestly; do not force them into one chain.',
  '- Avoid loops: if the same approach fails twice or several consecutive steps yield no new information, immediately switch APIs, switch data sources, or split the problem smaller; record what you tried and why it failed in `api.relay` before changing direction.',
].join('\n')

/**
 * Work-only file & authoring rules (`<files_rules>`): paths / aliases, node-writing
 * lookups, and the `files.*` byte boundary. These only make sense on layers that actually hold
 * `api.files` / writable `api.node` (work); the role layer never writes files or nodes, so it
 * does not carry this block in its shared prefix.
 */
export const FILE_AUTHORING_GUIDE = [
  '### 3. Paths, aliases, and file boundaries',
  '- Look up before writing a node: before changing a node, call `api.node.help(kind)` to check its fields and topology.',
  '- Claim before writing: `api.node.claim(id)` → write → `api.node.release(id)`. Without a claim, a write is refused; a node held by another agent refuses both read and write (`NODE_CLAIMED`), so ask that agent in private chat instead of retrying. System-dispatched writes arrive with `claimMode:"system"` and `claimedByCurrentWork:true` — write directly, do not re-claim, but always release when done.',
  '- `api.files.*` only reads / writes bytes and approved directories.',
  '- File / project paths on nodes always use relative aliases: `@files/{file}` means the current goal\'s single file area. `@workspace/…` and `@workspaces/…` are retired legacy spellings that canonicalize to `@files/…` for old data only — never produce them in new writes.',
  '- `api.files.*` accepts these `@` paths directly (resolved relative to the current goal / current node); avoid absolute paths unless the file is outside the goal or the user explicitly requires it.',
  '- The `url` of a web node is a web address and does not use `@` aliases; the same applies to file nodes with `fileKind: "web"`. Legacy `files/…` and `workspace/…` are compatibility-only read forms; do not produce them in new writes.',
].join('\n')