/**
 * What this file is: the **single registry of execute sandbox APIs**.
 *
 * One API registers three things here: signature, one-line purpose, full usage (with example).
 * `wrapApi` accepts only registered names; the Worker's allowlist, `__help()` body, the system
 * prompt's API index and the settings-page API catalog all derive from this table — implementation
 * and documentation are no longer written twice.
 *
 * Discipline:
 * - **The name is the primary key**: a full name like `node.read` appears once; renaming means a new API.
 * - **Usage must be writable from the doc**: examples use the `api.` prefix and are complete executable expressions.
 * - **Unregistered means nonexistent**: `wrapApi` throws on an unregistered name (blocked in both tests and runtime).
 * - **App data has no file paths**: doc / state / exam / sdoc / wf / method usage mentions only the
 *   corresponding API, never teaches the model to assemble `*.json`.
 * - **Legacy groups are marked `legacy`**: the equivalent new group is the only promoted entry
 *   (system-prompt group index and root help list non-legacy groups only); legacy groups stay
 *   registered and callable (old conversations still have their calls), and `api.<group>.__help()`
 *   still works — they are simply no longer recommended to the model.
 */

import { nodeApiGroupSpec } from './apiNodeDoc'

export interface ApiDoc {
  /** In-group method name, e.g. `read` */
  name: string
  /** Full name, e.g. `node.read`; top-level functions are the name itself */
  full: string
  /** Signature for humans to read and the model to copy */
  signature: string
  /** One-line purpose (used in the group list) */
  summary: string
  /** Full usage: when to use, boundaries, common pitfalls */
  usage: string
  /** Parameter notes (optional) */
  params?: string
  /** Return shape (optional) */
  returns?: string
  /** Main example (required) */
  example: string
  /** Additional examples */
  examples?: string[]
  /**
   * **Counterintuitive boundary** attached to the static compact reference (renderCompactApiDocumentation), one line.
   * Only entries 'impossible to guess from the signature and costly to get wrong'; full usage stays in usage (__help on demand).
   */
  trap?: string
}

export interface ApiGroupDoc {
  key: string
  label: string
  /** One-line index entry in the system prompt */
  intro: string
  /** Group description in `__help()` */
  usage: string
  /** Group-level example (optional) */
  example?: string
  apis: ApiDoc[]
}

type ApiSeed = Omit<ApiDoc, 'full'> & { full?: string }

/** Full display signature: in-group signatures omit the api. prefix, added once for display (avoid api.api.agent) */
export function apiDisplaySignature(api: Pick<ApiDoc, 'full' | 'signature'>): string {
  return api.full.includes('.') ? `api.${api.signature}` : api.signature
}

const a = (
  name: string,
  signature: string,
  summary: string,
  usage: string,
  example: string,
  extra: Partial<ApiSeed> = {},
): ApiSeed => ({ name, signature, summary, usage, example, ...extra })

const g = (
  key: string,
  label: string,
  intro: string,
  usage: string,
  apis: ApiSeed[],
  example?: string,
): ApiGroupDoc => ({
  key,
  label,
  intro,
  usage,
  ...(example ? { example } : {}),
  apis: apis.map((x) => ({
    ...x,
    full: x.full ?? (key === 'core' ? x.name : `${key}.${x.name}`),
  })),
})

/**
 * All API groups. The order is the display order in the system prompt and settings page:
 * learning data first (most used), then tools, then runtime facilities.
 */
const nodeGroup = nodeApiGroupSpec()

export const API_GROUPS: ApiGroupDoc[] = [
  /* ---------- Execution control (top-level functions) ---------- */
  g(
    'core',
    'Execution control',
    'Top-level functions not under any group, called directly by name (the ones allowed for this role are listed below).',
    `This group is not an object; write directly on api (no group name): cross-group execution primitives. ask supports linked forms and profile writes; fetch is an alias of web.fetch (array = concurrent batch); see views images and specified PDF pages — see each signature and boundary below; anything not listed below is unavailable to you.`,
    [
      a('help', 'help()', 'API overview', 'Callable at any time. Returns group names and one-line descriptions, not full signatures; use api.<group>.__help() for details.', 'const overview = await api.help()'),
      a(
        'pathlist',
        'pathlist()',
        'Get a list of app-related paths (one text block, indentation means parent/child directories)',
        'Registered locations: user directory, data root, each goal directory, current goal, current agent, agent skills directory, current goal files area. ' +
          'Returns plain text: first line `prefix: ...` is the common prefix; remaining lines are `name: remainder  # usage`, with two-space indentation for parent/child and child lines writing only the remainder after the parent. ' +
          'Absolute path = prefix + "/" + remainders of this line and all ancestor lines in order; remainder `.` means prefix itself — the whole list costs only tens of tokens. ' +
          'Values are computed live: after switching goal, session, or agent the next call is fresh. Paths can feed files.* / process.* directly.',
        `const tree = await api.pathlist()
// prefix: C:/Users/me/AppData/Roaming/unyra
// root: .  # unyra data root (parent of users)
// user: users/u1  # current user data directory
//   agent: agents/tutor  # current agent directory
//     skills: skills  # external skill directory
//   goals: goals  # parent of all goals
//     goal: g1  # current goal directory
//       files: files  # goal files root (@files)`,
        { trap: 'First line is prefix; remaining lines are remainders relative to parent line (not prefix); `.` means prefix itself' },
      ),
      a('wait', 'wait(ms | { seconds })', 'Wait some time before continuing', 'For waiting on async results, page loads, or user actions; max 120 seconds. Do not use it to burn time on pure computation.', 'await api.wait(800)'),
      a(
        'ask',
        'ask({ title?, questions })',
        'Show a structured form and block until the user answers; each question is { prompt (question text, NOT text/key/label), type: single|multiple|short|slider|dual_slider|upload, options?: string[] (2–8, required for single/multiple) }; ask only when the answer changes the artifact, otherwise state the assumption and continue',
        'Question item fields: prompt (required question text), type one of single / multiple / short / slider / dual_slider / upload (there is no "text"; free text = short), options 2–8 items for single/multiple, when for linkage, userInfo writes answers directly into the profile. Every receipt includes askId, waitedMs and timeoutMs (25s deadline). User cancel returns cancelled:true; timeout returns timedOut:true plus recommendedAction (no pending/background answer — the form is closed and the answer will not arrive later). If the missing profile info does not change the artifact, state the assumption and continue instead of asking. Works also for work: the form appears in the owning role\'s channel ask bubble, with countdown, without going through the role\'s mind.',
        `const r = await api.ask({
  title: 'Confirm difficulty',
  questions: [{ type: 'single', prompt: 'Which level do you want to practice?', options: ['Basic', 'Intermediate', 'Challenge'] }],
})`,
      { trap: 'Question item field must be prompt (not text/key/label/title); type is one of single / multiple / short / slider / dual_slider / upload — "text" is invalid (free text = short); single / multiple options are 2–8 items, strings or { label, value }. User cancel returns { cancelled: true }, timeout returns { timedOut: true, recommendedAction, waitedMs, timeoutMs, askId } — check both before reading answers, follow recommendedAction on timeout, and do not resend the same form; ask only when the answer changes the artifact (direction / scope / difficulty); for non-blocking profile gaps (major / background / habits), state the assumption in the deliverable and use a self-check instead of blocking on a form' },
      ),
      a('tiktok', 'tiktok()', 'Play a system chime', 'Use when the user\'s attention needs to be called back; do not chime repeatedly.', 'await api.tiktok()'),
      a('compact', 'compact({ summary, tasks? })', 'Submit a context handoff summary', 'Call only in a compaction round; summary is the handoff summary, tasks are unfinished items. Old messages become inactive after this round ends.', `await api.compact({ summary: '## Covered\\n- Definition of limit', tasks: ['Continue with the squeeze theorem'] })`, { trap: 'Call only in a compaction round; old messages become inactive after this round ends; do not call repeatedly or repeat the summary to the user' }),
      a('fetch', 'fetch(url | { url } | urls[], { maxChars? })', 'Fetch a web page as Markdown (alias of web.fetch); array = concurrent batch', 'Exactly equivalent to api.web.fetch; this is the name taught in prompts. Returns { ok, title, content, error? }; failures do not throw — check ok first; batch via array (up to 5 pages at once, returns { ok, results: [...] }, one failure marks only itself); maxChars truncates directly, saving your own slice.', `const pages = await api.fetch([url1, url2], { maxChars: 6000 })`, { trap: 'Array = concurrent batch (max 5 pages); failures do not throw — check r.ok before reading content' }),
      a(
        'see',
        'see(url | "moji:static/<uuid>" | local path | base64 | { url?, base64?, mime?, name? } | { pdf?, page?, name? })',
        'View an image or a specified page of a PDF (attached to your next step)',
        'Use when you need to actually see something: image links found on web pages or APIs, asset-library reference moji:static/<uuid> (or stored image uuid), @files / local image relative paths, base64 images in code/files, data URLs in @files files, ' +
          'charts and layout in paper/handout/scanned PDFs. Images go through the image channel (same mechanism as the image-viewing api); the receipt itself has no image content — do not put base64 in the return value. Images accept five forms: http(s) image URL, asset reference moji:static/<uuid>, asset uuid or @files image relative path, data:image/...;base64,..., raw base64 (detected by mime param or magic bytes). ' +
          'For PDFs use { pdf, page }: pdf accepts http(s) URL, asset reference moji:static/<uuid>, or user-relative file path; page is 1-based, single or array (up to 4 pages at once), omitted = page 1 — renders pages as images only, no text layer; ' +
          'some CJK PDFs with non-embedded fonts may miss glyphs. Image limit 12MB, PDF limit 32MB; compress large images to long edge 1568 before storing; identical images reuse the existing asset entry. For multi-page content call page by page, starting with the pages you need most.',
        `const r = await api.see('https://example.com/chart.png')
if (r.ok) { /* image is in your next step; just describe it */ }
const s = await api.see('moji:static/<uuid>')
const p = await api.see({ pdf: 'moji:static/<uuid>', page: [1, 3] })`,
      { trap: 'Receipt itself has no image (image attached in your next step); never put base64 into return values; PDF max 4 pages at once' },
      ),
    ],
  ),

  /* ---------- Learning data ---------- */
  g('node', 'Node universe', nodeGroup.intro, nodeGroup.usage, nodeGroup.apis, nodeGroup.example),
  g(
    'memory',
    'Memory',
    'Cross-conversation memory: CRUD for working memory (this goal) / long-term memory (cross-goal). Memory belongs only to the current Agent entity.',
    `Memory does not enter context automatically: list / get when needed. The two types have clear roles — do not mix them:
- type:'work' (working memory, default): "what happened / what to do / how / process / result" in this goal.
  Only conversations in this goal can read it; if an entry becomes a burden, delete it directly (no confirmation needed).
- type:'long' (long-term memory): impressions of the user, schedule, important agreements from chats. Readable in any goal;
  deletion requires explicit confirmation: api.memory.delete(uuid, { confirm: true }).
One memory = one topic: title states it in one line, content holds details, keys are search keywords.
To supplement an existing entry use update — do not create a duplicate.`,
    [
      a('list', 'memory.list({ type? }?)', 'List memory entries', 'Returns count / long / work and a summary per entry (no full text); type can filter one kind.', `const mem = await api.memory.list({ type: 'long' })`),
      a('context', 'memory.context({ scope?, maxChars? })', 'One-page overview: recent memory summaries', 'Fetch one page at the start (profile, path and other stable info are inside), saving list + per-item get. scope: work (default, this goal) | long; default truncates to 600 chars.', `const ctx = await api.memory.context({ scope: 'work', maxChars: 600 })`),
      a('get', 'memory.get(uuid)', 'Read one memory in full', 'Fetch title / keys / content / time by uuid; invisible entries are treated as nonexistent.', `const one = await api.memory.get(mem.items[0].uuid)`),
      a('create', 'memory.create({ type, title, keys?, content })', 'Create a memory', 'type: work (this goal) | long (cross-goal); when title is omitted use the first line of content.', `await api.memory.create({ type: 'work', title: 'This round progress', keys: ['limit', 'progress'], content: 'Covered the squeeze theorem; next round do two inequality problems.' })`, { trap: 'One memory = one topic; to supplement the same topic use update on the original, do not create a duplicate' }),
      a('update', 'memory.update(uuid, { title?, keys?, content?, type? })', 'Update a memory', 'Changes only given fields; changing type moves it (work ↔ long).', `await api.memory.update(one.uuid, { content: 'Added: inequality direction may still be wrong.' })`),
      a('delete', 'memory.delete(uuid, { confirm? }?)', 'Delete a memory', 'Working memory deletes directly; long-term memory requires { confirm: true }, otherwise returns a note.', `await api.memory.delete(one.uuid)`, { trap: 'Long-term memory requires { confirm: true } to delete' }),
    ],
    `// See what exists before deciding what to remember
const mem = await api.memory.list()
if (!mem.items.some((x) => x.title === 'User schedule')) {
  await api.memory.create({ type: 'long', title: 'User schedule', keys: ['schedule'], content: 'Usually studies after 1am; slow to reply in the morning.' })
}`,
  ),
  g(
    'schedule',
    'Schedule',
    'Schedule items for the user: list, create, update, complete, delete; the host rings a reminder when due.',
    `A schedule is a reminder for the user, not a plan for you to execute: after writing it, the host rings and shows the item in the top bar when due,
and the user confirms or snoozes it — do not confirm for the user, and do not sleep waiting for the time.
Use "HH:mm" for time and "YYYY-MM-DD" for date; omitted date = today (if that time has passed today, move to tomorrow; the receipt says so).
remindBefore is minutes to remind early, default 0 (on time).
Before scheduling, call api.schedule.list() to see today's items — do not schedule the same thing twice or in bulk.`,
    [
      a('list', 'schedule.list({ from?, to?, days? }?)', 'List schedule items in a date range', 'Default: 7 days from today; returns id / date / time / title / done / reminder mode per item.', `const s = await api.schedule.list({ days: 3 })`),
      a('create', 'schedule.create({ title, date?, time, minutes?, remindBefore?, note? })', 'Create a schedule item', 'title and time required; omitted date = today. minutes is duration (display only), remindBefore default 0. Returns id and reminder time.', `await api.schedule.create({ title: 'Review squeeze theorem', date: '2026-10-20', time: '19:30', minutes: 45, remindBefore: 10 })`),
      a('update', 'schedule.update(id, { title?, date?, time?, minutes?, remindBefore?, note?, done? })', 'Update a schedule item', 'Changes only given fields; done:true marks complete (no more reminders).', `await api.schedule.update(id, { time: '20:00' })`),
      a('complete', 'schedule.complete(id)', 'Mark complete', 'No more reminder after completion; this records "the matter is done".', `await api.schedule.complete(id)`),
      a('remove', 'schedule.remove(id)', 'Delete a schedule item', 'Irreversible; delete only when the user explicitly no longer wants it.', `await api.schedule.remove(id)`),
    ],
    `// Check today's items before scheduling another
const today = await api.schedule.list({ days: 1 })
if (!today.items.some((x) => x.title.includes('review'))) {
  await api.schedule.create({ title: 'Review squeeze theorem', time: '19:30', minutes: 45, remindBefore: 10 })
}`,
  ),
  g(
    'tmp',
    'Temporary variables',
    'Temporary data in the current node scope: large intermediate results, cross-call passing.',
    `tmp.* is stored per current node and does not enter context. Good for stashing large JSON from browser/search
and reading it only inside orchestration. Do not use as long-term storage — use doc / state / res for that.`,
    [
      a('set', 'tmp.set({ key, value, ttlMs? })', 'Store a temporary value (async, must await)', 'value can be any structured-cloneable value; ttlMs auto-clears on expiry. `api.tmp.*` are Promises in the sandbox: a set without await may still persist by side effect, but get always returns a Promise. Receipt includes `chars`, `limit` and `remainingMs`; exceeding `limit` fails before storing.', `await api.tmp.set({ key: 'searchRaw', value: results })`),
      a('get', 'tmp.get(key)', 'Get a temporary value (async, must await, returns { found, value, reason? })', 'Returns { key, found:true, value } or { key, found:false, reason: "never-set" | "expired" }; never throws. Must write `const { found, value } = await api.tmp.get(key)`; reading .value without await gives undefined and the Worker gives an explicit error.', `const { found, value } = await api.tmp.get('searchRaw')`, { trap: 'Without await you get a Promise, not { value }; do not read .value on an unawaited result. On found:false check reason before retrying or re-setting.' }),
      a('has', 'tmp.has(key)', 'Whether a key exists', 'Returns { key, found }.', `const hit = await api.tmp.has('searchRaw')`),
      a('del', 'tmp.del(key)', 'Delete a temporary value', 'Returns { key, deleted }.', `await api.tmp.del('searchRaw')`),
      a('list', 'tmp.list()', 'List temporary values of the current node', 'Returns { items: [{ key, chars, remainingMs, ... }] }.', `const list = await api.tmp.list()`),
      a('clear', 'tmp.clear()', 'Clear temporary values of the current node', 'Returns { removed }.', `await api.tmp.clear()`),
    ],
  ),
  g(
    'exam',
    'Exam (paper creation / attempt side)',
    'Create papers, read papers, grade, write wrong-answer explanations, delete papers.',
    `A paper is a .exam.xml in files + a file node with the exam viewer: create directly with api.exam.create({ title, kind, level, minutes, questions }), which writes an XML under the goal files and attaches the node to the current knowledge point; do not use api.node.create({ kind: "exam" }).
exam.* also manages the attempt side: after submission exam.read() reads the attempt, exam.grade(...) grades it, exam.explain(...) writes explanations.
Reading is always allowed; grading and explanation are stage-constrained (cannot delete while a paper awaits closing). User answer facts (answers/inputs/dwell/blurs) must never be rewritten.`,
    [
      a('create', 'exam.create({ title, kind, level, minutes, questions })', 'Create a new exam paper file', 'Each question: { type, stem, options?, answer?, rubric?, points? }; writes .exam.xml under goals/{goalId}/files and reuses an empty paper shell on the canvas.', `await api.exam.create({ title: 'Limits quiz', kind: 'quiz', level: 'medium', minutes: 0, questions: [{ type: 'single', stem: '...', options: [{ id: 'A', text: '...' }], answer: ['A'], points: 1 }] })`),
      a('read', 'exam.read(attemptId? | { attemptId?, offset?, limit? })', 'Read paper and attempt (paginated by default)', 'Without attemptId reads the latest; default max 30 questions per call, if questionPage.nextOffset is returned continue with the next page. Grading must read every question before submitting results; small papers return all at once.', `const paper = await api.exam.read({ limit: 30 })`, { trap: 'A 50-question paper will not return all at once; when questionPage.nextOffset is non-null, continue with the same attemptId and offset — do not grade yet' }),
      a('grade', 'exam.grade({ attemptId?, passed?, summary?, results })', 'Grade and record', 'Each result: { questionId, correct, score, maxScore, comment, by }; passed decides whether the node is marked mastered. Change only the evaluation layer, never user answer facts.', `await api.exam.grade({ passed: true, summary: 'Basics all correct; inequality direction still needs practice.', results: [{ questionId: 'q1', correct: true, score: 1, maxScore: 1, comment: 'Correct', by: 'agent' }] })`, { trap: 'Write only the evaluation layer (status / results / passed / summary / explanation); user answer facts (answers / inputs / dwell / blurs) must never be rewritten' }),
      a('rotateSheet', 'exam.rotateSheet({ sheetIndex?, degrees?, attemptId? })', 'Rotate the whole handwritten answer sheet clockwise', 'If the photo is sideways or upside down, straighten the whole sheet before cropping (degrees default 90, options 90/180/270). After rotating, the upright image is automatically attached back to the model for confirmation in the next hop.', `await api.exam.rotateSheet({ sheetIndex: 0, degrees: 90 })`),
      a('previewCrop', 'exam.previewCrop({ questionId, box, sourceImage?, attemptId? })', 'Preview crop with a red box', 'Draws a prominent red box of the intended crop on the original image and attaches it back for visual inspection by the model. The model checks for truncated stems, missing formulas, or too-large/small ranges; adjust box and preview again if imperfect, then call cropAnswer to actually crop.', `await api.exam.previewCrop({ questionId: 'q1', box: [120, 50, 480, 950] })`),
      a('cropAnswer', 'exam.cropAnswer({ questionId, box, sourceImage?, attemptId? })', 'Crop handwritten answer and attach to the question', 'Crops a question\'s handwritten region from a phone photo and attaches it to that question for review. box is [ymin, xmin, ymax, xmax] (0–1000, e.g. [120, 50, 480, 950]) or { x, y, width, height }.', `await api.exam.cropAnswer({ questionId: 'q1', box: [100, 50, 450, 950] })`, { trap: 'box is [ymin, xmin, ymax, xmax] (0–1000); use previewCrop red-box preview before actual cropping' }),
      a('explain', 'exam.explain({ content, attemptId? })', 'Write wrong-answer explanations', 'Second step after grading, stored on the same attempt record; content is Markdown explanation, and the record file opens automatically after writing.', `await api.exam.explain({ content: '## Wrong-answer analysis\\n\\nQuestion 2 went wrong at...' })`),
      a('delete', 'exam.delete({ id? })', 'Delete an unattempted paper', 'Attempted papers are learning records the agent cannot delete; only clean empty drafts.', `await api.exam.delete({ id: 'ex_xxx' })`),
    ],
  ),
  g(
    'fileSpec',
    'File content generation spec library',
    'Tells the agent how to write each file type: structure schema, writing steps, minimal example, and post-write self-check.',
    `The "generate content" button on a canvas file node dispatches the generic \`file-content\` workflow to the corresponding agent; the role forwards it to work, and work reads this spec before writing.
doc= is the source teaching document; classroom / superdoc reinterpret it, not guessed from the classroom shell's parentId.
The role layer only opens list (id / extension / one-liner); the work layer has get (full schema / guide / example) and validate (format self-check).
If the same type spec was already fetched in this conversation, reuse it — do not call get repeatedly.
Writes always go back to the real file at the node's current url; do not create new files or change node id / links; after writing you must validate, fix errors and revalidate; read back the node before delivery — the file name may auto-rename from the content title.`,
    [
      a('list', 'fileSpec.list()', 'List file types that support content generation', 'Returns only id / label / extensions / summary, without detailed schema; callable from the role layer.', `const { specs } = await api.fileSpec.list()`),
      a('get', 'fileSpec.get(id)', 'Get full writing spec for a file type', 'Returns schema / guide / example / validator. Take id from list, e.g. exam / superdoc / classroom / markdown / txt / tex / word / html. Work layer only; blocked for role layer, dispatch to work via api.work.send first.', `const { spec } = await api.fileSpec.get('exam')`, { trap: 'Only ids from the list are supported; do not call again for a type already fetched this conversation' }),
      a('validate', 'fileSpec.validate({ id, url | node | content })', 'Validate content format after generation', 'url takes precedence; if you do not want to track the path pass node (node id / path / "current"), and the validator reads the node\'s current data.url — after writing, the content title may auto-rename, so validating with the old path will fail to find the file. Use content only for temporary content. Returns ok / valid / errors / warnings / stats / summary. If validation fails you must fix the file and revalidate. Word only checks file size.', `const check = await api.fileSpec.validate({ id: 'exam', node: '6c45e5b4-c710-48f7-bb93-7ce42fa616fd' })`, { trap: 'Pass at least one of url / node / content; non-empty errors means it failed; if the file is missing, first read the auto-rename note in the receipt' }),
    ],
  ),
  g(
    'userInfo',
    'Learner profile',
    'Nickname, age, education, major background, current role, skills, etc.',
    `The profile does not enter the system prompt; call get once when tailoring to this person. update is incremental —
write only fields passed in. Avatar is a display field and is not read/written here.`,
    [
      a('get', 'userInfo.get()', 'Read learner profile', 'Returns the model-facing profile (without avatar); error when no current user. Fetch once before personalizing explanations.', `const me = await api.userInfo.get()`),
      a('update', 'userInfo.update({ field: value })', 'Incrementally update profile', 'Unrecognized fields are explained one by one; do not pass a pile of uncertain values at once.', `await api.userInfo.update({ major: 'Computer Science', level: 'Undergraduate' })`),
    ],
  ),
  g(
    'method',
    'Persistent functions',
    'Goal-level executable function source: list, create/overwrite, delete, call.',
    `method stores executable code; name is identity, same-name create overwrites.
Buttons in super documents can only act through api.method.call too.`,
    [
      a('list', 'method.list()', 'List existing functions', 'Returns name, size, and update time, without source; check whether a same-name function exists before calling.', `const fns = await api.method.list()`),
      a('create', 'method.create({ name, code })', 'Create/overwrite a function', 'code is anonymous function source whose first parameter is api; compiled and validated on creation. Returns id / parameters / callWith.', `await api.method.create({ name: 'countPeriods', code: '((api, path) => { const d = await api.files.read(path); return (d.content.match(/。/g) ?? []).length })' })`, { trap: 'The first parameter of code is api, but do not pass api when calling method.call: method.call("name", other args); the create receipt\'s callWith is the correct form' }),
      a('delete', 'method.delete(name)', 'Delete a persistent function', 'Irreversible; functions called by super document buttons will break — tell the user before deleting.', `await api.method.delete('countPeriods')`),
      a('call', 'method.call(name, ...args)', 'Execute a function', 'The host injects api automatically; ...args start from the function\'s second parameter — do not pass api manually. Non-cloneable return values fold into a description and do not fail the whole execute batch.', `const n = await api.method.call('countPeriods', 'limits')`, { trap: 'First arg of method.call is the function name; the second starts the parameters after api in the function declaration' }),
    ],
  ),
  g(
    'workflow',
    'Workflows (read-only)',
    'View registered workflow definitions of this agent: parameter declaration + todo template. Cannot create, delete, or trigger.',
    `Workflows are not prompts and do not auto-execute. Both role and work can only read \`list\` / \`get\`:
role uses it to decide which procedure to dispatch; work reads parameters and todo template then executes;
actual execution calls \`api.work.send({ id, workflow: { id, params } })\` (role side),
and the work side builds the task.`,
    [
      a('list', 'workflow.list()', 'List workflows claimed by the current Agent', 'Returns entries claimed by the current Agent entity in the global registry; different Agents see different lists. UI-bound entries also carry `uiLabel` and `legacyId` (e.g. UI "Start lecture" → teach-doc / legacy teach-node) so a UI instruction or button label can be matched directly.', `const flows = await api.workflow.list()`),
      a('get', 'workflow.get(id)', 'Get a workflow\'s full definition', 'Returns id / name / description / params / todoList (plus uiLabel/legacyId when UI-bound); parameters and template are here. `id` also accepts legacy aliases (teach-node / start-lecture / outline / exam / superlab) and resolves to the canonical workflow. Parameters with `default` may be omitted; those without default are required.', `const flow = await api.workflow.get('teach-doc')`),
    ],
  ),
  g(
    'task',
    'Task list',
    'Work-only: create / view / add, edit, delete todos, submit task when done.',
    `task belongs to the current work session; an unsubmitted task blocks new task.create and workflow dispatch,
and triggers forced wake-ups when work tries to close early (up to 5 times).
todo fields: index (from 0), title, description, flag (true=done), comment.
task.submit requires all todos completed by default; \`force:true\` forces submission.`,
    [
      a('create', 'task.create({ title?, description?, todos? })', 'Create the current task', 'todos may be strings or { title, description?, flag?, comment? }; fails if an unsubmitted task already exists.', `await api.task.create({ title: 'Organize structure', todos: ['Read document', 'Write chapters'] })`),
      a('list', 'task.list()', 'List todos of the current task; returns { ok, task, todos, progress } — todos is top-level, NOT task.todos', 'Returns { ok, task, todos, progress }; the list appears only at top-level todos (not duplicated in task). No task: task=null, progress="0/0". Long todo title / description / comment are truncated, and truncated titles get a full-text detail field — saves context without losing locators.', `const t = await api.task.list()`),
      a('add', 'task.add(todo)', 'Append a todo', 'todo needs at least title; index auto-appends to the end.', `await api.task.add({ title: 'Self-check omissions' })`),
      a('delete', 'task.delete(index)', 'Delete a todo', 'Remaining todos are reindexed automatically after deletion.', `await api.task.delete(1)`),
      a('update', 'task.update({ index, title?, description?, flag?, comment? })', 'Update todo or mark complete', 'Only flag:true marks complete; comment is only a note and does not auto-complete or change flag. Changes only given fields. Receipt contains only index, flag, progress, and fields actually changed — not the whole task.', `await api.task.update({ index: 0, flag: true, comment: 'Verified' })`),
      a('submit', 'task.submit({ force? })', 'Submit the current task', 'Requires all todos completed by default; force:true forces submission. After submitting, task no longer blocks work. Receipt contains only status, submittedAt, progress, forced/pending — not the whole task.', `await api.task.submit()`),
    ],
  ),
  g(
    'delivery',
    'Delivery ledger',
    'Record this round\'s file changes and reference citations at the bottom of the message (one per line, overflow omitted). Role-only; work delivery returns together with host.send.',
    `Call only when something was actually delivered: after writing or editing documents, handouts, structure, papers, or files, record once.
The delivery ledger has two lists, \`files\` + \`sources\`: files go into \`files\` one by one; external sources actually cited in the text go into \`sources\` one by one (title + http(s) URL); if there are no external sources pass \`sources: []\` — pure local creation only recording files is not missing sources, and never fabricate URLs (sandbox rejects).
Do not call when there is no deliverable — empty records are not displayed, and random entries only add noise.
Role ledger is per current round; multiple submissions merge and dedupe (paths / URLs unique). Work does not call this API; it returns the ledger inside \`host.send({ delivery })\`.
This ledger is for the UI, not for repeating in \`text\`: \`text\` need not repeat the file list and source list.`,
    [
      a('submit', 'delivery.submit({ files?, sources? })', 'Record this round\'s delivery',
        'files: [{ path, title?, action?: created|updated|deleted, note?, goalId? }]; sources: [{ title, url }] (http/https only, may be []). path is a real path only — the content browser decides how to open it when clicked: ① teaching document: `@docs/<nodeId>`; ② goal file: its actual path from the write receipt, e.g. `@files/file.ext` (superdoc `.sdoc.html`, classroom `.lesson.xml`, exam `.exam.xml` and record HTML all use their real file path), or `@goal/<file>` under the goal root; ③ external file: a full absolute path (e.g. `C:/Users/.../report.pdf`). Optional title is display-only (teaching docs resolve the node title automatically); no nodeId field, no data-tree title path, no bare uuid, no type suffixes (/teaching, /exam...), no `@workspace` / `@workspaces`. If the path is wrong or the target was deleted / disk file missing, the UI downgrades that line to non-clickable plain text. Returns { ok, files, sources, error? }; role ledger is per current round.',
        `await api.delivery.submit({ files: [{ path: '@docs/<node-uuid>', title: 'Document title', action: 'updated', note: 'Added squeeze theorem section' }], sources: [{ title: 'Essential Calculus', url: 'https://example.com/book' }] })`, { trap: 'Do not call without deliverables; paths must be real paths: teaching docs use @docs/<nodeId>, files use their receipt path (@files/... / absolute); title is optional display text only (never a substitute for path) — never send nodeId; unresolvable entries degrade to plain text' }),
    ],
  ),
  g(
    'web',
    'Web fetch and search',
    'Fetch web pages as Markdown, search the web and summarize (verification needed for creative deliverables and web-related coding; not for pure local debugging).',
    `Decide first whether to search: creative work such as creating goals / planning structure / writing handouts / creating exams needs verification from authoritative sources;
deterministic work such as pure algorithms, local logic, debugging your own code, format conversion, computation and organizing do not search.
Exception: code that calls third-party APIs or depends on protocols / specs / SDK behavior must search — read official docs first, never guess API behavior. Stop when one search is enough.
Verification means really reading sources: after search pick 1–3 most authoritative results and fetch full text; writing from snippets alone is just going through motions.
Fetch failures do not throw ({ ok:false, error }); search defaults to 5 results, default contentMode:"snippet" (summary-level, no full text).
Never dump raw results of multiple queries into context in full — filter fields first.`,
    [
      a('fetch', 'web.fetch(url | { url })', 'Fetch a web page as Markdown', 'Same as api.fetch; 8-second hard timeout — on timeout or failure switch sources, never retry the same URL. Use it to read authoritative originals for creative research and web coding (snippets are not evidence).', `const page = await api.web.fetch('https://example.com/spec')`, { trap: '8-second hard timeout: on failure switch source, never retry the same URL' }),
      a('search', 'web.search({ query, count?, contentMode? } | query, opts?)', 'Web search', 'Returns { ok, results: [{ title, url, snippet, summary, rerank_score, authority?, content? }] }. Default contentMode:"snippet" (summary only, no body); use web.fetch to read originals; pass contentMode:"full" only when full text is truly needed in the search receipt. Add domain qualifiers to broad terms. Call for creative deliverables (goal / structure / handout / exam) and web coding (API / protocol / spec / SDK); do not call for pure algorithms, local debugging, computation, or format conversion.', `const r = await api.web.search({ query: 'squeeze theorem textbook explanation', count: 5 })`, { trap: 'Default returns snippets only; read 1–3 most authoritative full texts with web.fetch — do not cram search bodies into context' }),
    ],
  ),
  g(
    'browser',
    'Agent browser tabs',
    'Web tabs in this agent\'s scope: share the document-area tab bar with user web pages, isolated by owner + agentId; when opened on the agent page they enter the side panel; on other pages they land silently in the tab bar without stealing focus.',
    `Operation loop: index (get a semantic outline with [id]s, piercing Shadow DOM) → text/inspect (expand and read body / state) → click/fill/press/scroll (center-scroll and dispatch full user actions).
tabId may be omitted, defaulting to this agent\'s most recently active tab; target accepts a numeric index from the outline (e.g. 12) or a CSS selector.
Manage only tabs opened by this agent\'s api.browser.open: user web pages from the address bar and other agents\' tabs are rejected, and login states are isolated.
This is the user\'s real logged-in session: confirm irreversible actions such as submission, payment, or deletion with api.ask first.`,
    [
      a('open', 'browser.open(url)', 'Open a web tab in this agent\'s scope', 'Plain keywords are treated as search terms; returns tabId. On the agent page, switches to the side panel first; elsewhere lands silently in the tab bar without interrupting reading. Check tabs first to avoid opening the same URL twice.', "const tab = await api.browser.open('https://example.com')"),
      a('tabs', 'browser.tabs()', 'List this agent\'s browser tabs', 'First step of any task; address tabs by tabId afterward. Lists only tabs in this agent\'s scope — not user web pages or other agents\' tabs.', 'const tabs = await api.browser.tabs()', { trap: 'Operate only your own scope; web tabs the user is viewing are not yours' }),
      a('activate', 'browser.activate(tabId)', 'Make this the agent\'s active tab', 'If the target URL is already open, activate it instead of open; changes only the default target of browser.*, not the document-area current tab.', 'await api.browser.activate(tabId)'),
      a('close', 'browser.close(tabId | tabId[])', 'Close this agent\'s browser tabs', 'Close intermediate search / trial tabs when done; never touch user web tabs.', 'await api.browser.close(tabId)'),
      a('index', 'browser.index(tabId?, opts?)', 'Get a page semantic outline', 'Deeply pierces Shadow DOM and iframes; returns compact structured text with [id]s. Body areas and patterned lists are folded automatically.', 'const page = await api.browser.index()'),
      a('text', 'browser.text(tabId?, target, opts?)', 'Read node text in depth', 'Used to unfold body areas or grab full text of a specific container; supports { maxChars, offset } pagination.', 'const article = await api.browser.text(4)'),
      a('inspect', 'browser.inspect(tabId?, target)', 'Inspect node properties', 'Reads tagName, value, placeholder, href, checked, disabled, and geometry.', 'const info = await api.browser.inspect(3)'),
      a('click', 'browser.click(tabId?, target, opts?)', 'Smart node click', 'Smooth-scrolls to center and dispatches a full pointer/mouse event sequence; pierces Shadow DOM.', 'await api.browser.click(12)'),
      a('fill', 'browser.fill(tabId?, target, text, opts?)', 'Smart text input', 'Supports native inputs, React controlled inputs, and contenteditable rich text; { pressEnter: true } presses Enter.', "await api.browser.fill(3, 'calculus', { pressEnter: true })"),
      a('type', 'browser.type(tabId?, target, text, opts?)', 'Character-by-character simulated typing', 'For complex Shadow DOM rich text boxes (e.g. Bilibili comments), dispatches a full keydown/beforeinput/input/keyup/IME key sequence.', "await api.browser.type(25, 'real comment text')"),
      a('press', 'browser.press(tabId?, key, target?)', 'Simulate a key press', 'Presses a key (e.g. "Enter", "Escape", "Tab", "ArrowDown").', "await api.browser.press('Enter')"),
      a('scroll', 'browser.scroll(tabId?, opts?)', 'Scroll page or container', 'opts: { to: "top" | "bottom" } or { by: pixels } or { target: node }; returns { atBottom }.', 'await api.browser.scroll({ by: 800 })'),
      a('query', 'browser.query(tabId?, selector, opts?)', 'Query selector across all Shadow DOM', 'Traverses all shadowRoots and returns matching candidates (each with id, text, href, rect, visible, etc.) — resolves multi-target conflicts in one shot.', "const btns = await api.browser.query('bili-comment-box >>> button')"),
      a('waitFor', 'browser.waitFor(tabId?, targetOrText, opts?)', 'Smart wait for a node or text', 'Polls until an async-rendered component or prompt text appears (configurable timeoutMs) — no blind sleeping.', "await api.browser.waitFor('bili-comment-box', { timeoutMs: 5000 })"),
      a('screenshot', 'browser.screenshot(tabId?, opts?)', 'Screenshot the web view', 'Captures the current page into the static asset library and returns a moji:static URL; with target, produces a DOM element long screenshot.', "const pic = await api.browser.screenshot()"),
      a('toImage', 'browser.toImage(tabId?, target, opts?)', 'Render a DOM element to image / long image', 'Converts the element to an image in the asset library; automatically isolates floating masks, sticky headers, and popups (isolate: true); stitched long image for very long articles (full: true). Also callable as elementImage.', "const pic = await api.browser.toImage('article', { isolate: true, full: true })"),
      a('toMarkdown', 'browser.toMarkdown(tabId?, target?, { saveTo? }?)', 'Convert DOM element to Markdown', 'Converts the element or body area to Markdown, preserving images, formulas, tables, and lists where possible; saveTo writes directly to the goal files area.', "const md = await api.browser.toMarkdown('article', { saveTo: '@files/article.md' })", { trap: 'For long text use { saveTo } to persist directly and avoid blowing up context' }),
      a('elementImage', 'browser.elementImage(tabId?, target, opts?)', 'DOM element to image (alias)', 'Alias of browser.toImage.', "const pic = await api.browser.elementImage(25)"),
      a('elementScreenshot', 'browser.elementScreenshot(tabId?, target, opts?)', 'DOM element to image (alias)', 'Alias of browser.toImage.', "const pic = await api.browser.elementScreenshot('article')"),
      a('eval', 'browser.eval(tabId?, code, { saveTo? }?)', 'Controlled JS execution in page context', 'Safely runs read-only / enumeration JS in the guest page and returns JSON; saveTo writes directly to the goal files area to protect context.', "const res = await api.browser.eval('return document.title', { saveTo: '@files/title.txt' })", { trap: 'Use { saveTo } to persist long results, do not return the whole text into context' }),
    ],
  ),
  g(
    'ui',
    'UI actions',
    'Toasts, pointing to documents, scrolling, screenshots, opening super documents, controlled DOM.',
    `UI actions are "for the user to see", not data reads/writes. Prefer ui.point for locating;
use screenshots only when you must visually see something.`,
    [
      a('toast', 'ui.toast(message)', 'Show a toast', 'One sentence, ≤200 chars; do not use it instead of a real reply.', `await api.ui.toast('Handout generated')`),
      a('point', 'ui.point(path?, tab?)', 'Open and point to a document', 'Opens a teaching document or file node in the document area and points to it; direct the user here after delivery.', `await api.ui.point('Limits')`),
      a('scroll', 'ui.scroll({ to?, by? })', 'Scroll the document area', 'to: top/bottom; by: pixels. Scrolls the document area, not a web page.', `await api.ui.scroll({ to: 'top' })`),
      a('screenshot', 'ui.screenshot()', 'Screenshot the document area', 'Captures into the asset library for the next step; only when you must visually see it.', `await api.ui.screenshot()`),
      a('superdoc', 'ui.superdoc(superdoc file node uuid) or ui.superdoc(host doc uuid, name)', 'Open a super document tab', 'A super document is a .html file node in files with viewer=superdoc. After writing, use the single-arg form with the file node\'s own uuid (the one from the node.create receipt) so the user sees it.', `await api.ui.superdoc('b77079f4-…')`),
      a('dom', 'ui.dom(async (root) => { ... })', 'Controlled DOM read/write', 'root provides exists/count/query/text/attr/html/rect/click, etc.; document area only.', `await api.ui.dom(async (root) => { return await root.text('h1') })`, { trap: 'Scope is only the document area — web pages inside browser tabs are not included' }),
    ],
  ),

  /* ---------- Generic files and runtime ---------- */
  g(
    'files',
    'Generic files (restricted)',
    'Only for the goal files area, static assets, and external files; cannot read/write app data.',
    `files.* is a generic filesystem, not the entry point for app data. Allowed scopes:
- '@files/**' (the current goal\'s single file area; all local artifacts and deliverables);
- '@goal/static/**' (static assets: image and attachment bytes referenced by documents);
- directories outside the data root that the user has granted.
Teaching documents, meta, exam papers, superdocs, chat.json, state.json, user.yaml,
workflow.json, method.json, reading.json and other app data always go through the matching api group;
files.* rejects them with a hint to the right group.`,
    [
      a('read', 'files.read(path, { encoding?, offset?, maxBytes? }?)', 'Read a real file', 'Non-app data only; text supports offset/maxBytes (char-based slice), binary returns base64. Nested string fields over 6000 chars are folded in receipts (first 300 / last 100 chars shown) with totalChars/shownRanges/nextOffset; continue with offset=nextOffset in 6000-char chunks.', `const src = await api.files.read('@files/main.py')`, { trap: 'Long file content comes back folded: read the next chunk with api.files.read(path, { offset: nextOffset }); do not guess the threshold.' }),
      a('write', 'files.write(path, content, { encoding?, overwrite? }?)', 'Write a real file', 'Creates parent directories automatically; non-app data only. Deliverables default to the goal files area (`@files/...`). Writing .exam.xml / .lesson.xml / superdoc HTML may auto-rename from the content title: the top-level url in the receipt is the authoritative path afterward (sync.renamed says whether it renamed); use it for validation and delivery, not the original path.', `const w = await api.files.write('@files/notes.txt', 'hello')`),
      a('edit', 'files.edit(path, { replace?: { target, replacement, all? }, edits?, content?, start?, end? }?)', 'Edit a real file', 'String replacement uses replace: { target, replacement, all? } (target is old string, replacement is new string — not replace+content); multiple edits use edits: [{ target, replacement }]; range replacement uses start/end (1-based line numbers) + content; non-app data only.', `await api.files.edit('@files/main.py', { replace: { target: 'print(1)', replacement: 'print(2)' } })`),
      a('list', 'files.list(path?)', 'List a directory', 'Lists only non-app data directories; app data is rejected — use api.node.list(). A directory that does not exist yet (e.g. fresh goal @files) returns ok:true with entries:[] and exists:false instead of failing.', `const items = await api.files.list('@files')`),
      a('stat', 'files.stat(path)', 'Stat a file or directory', 'Returns size, type, and timestamps; non-app data only.', `const st = await api.files.stat('@files/main.py')`),
      a('mkdir', 'files.mkdir(path)', 'Create a directory', 'Parents auto-created recursively; non-app data directories only (@files, external directories).', `await api.files.mkdir('@files/output')`),
      a('copy', 'files.copy(from, to, { overwrite? }?)', 'Copy a file or directory', 'Both ends must be non-app data; overwrite decides whether to replace an existing target.', `await api.files.copy('@files/a.txt', '@files/b.txt')`),
      a('move', 'files.move(from, to)', 'Move / rename', 'Both ends must be non-app data; rename app data through the node channel (api.node.update).', `await api.files.move('@files/a.txt', '@files/b.txt')`),
      a('delete', 'files.delete(path)', 'Delete file/directory', 'Non-app data only; irreversible — confirm first.', `await api.files.delete('@files/tmp.txt')`),
      a('download', 'files.download(url, path?)', 'Download a file', 'Downloads remote images, PDFs, or binary data straight to the specified file.', `await api.files.download('https://example.com/figure.png', '@files/figure.png')`),
      a(
        'imagesToPdf',
        'files.imagesToPdf({ images, output, title?, margin? })',
        'Combine multiple page images into one PDF',
        'images takes a path array in reading order (PNG/JPEG); supports @files / absolute paths. One image per page, auto A4 landscape/portrait according to orientation and centered proportionally; title goes into PDF metadata. Produce one PDF and one file node in the topology — never one node per image.',
        `await api.files.imagesToPdf({ images: ['@files/p1.png', '@files/p2.png'], output: '@files/article.pdf', title: 'Article title' })`,
        { trap: 'Image order is page order; PNG/JPEG only — convert WebP/GIF first. Do not pass a directory; files.list to get files first.' },
      ),
    ],
  ),
  g(
    'process',
    'Controlled processes',
    'Create, start, inspect, stop, and clean up native child processes.',
    `Process tasks do not run on creation — start begins them; lifetime is strongly bound to the app.
Do not use process to read/write app data — app data has dedicated apis; do not bypass files.* path limits either.
Ask with api.ask before irreversible commands.
No blind sleep waits: for short commands prefer process.run (create→start→event-driven wait→return output→cleanup in one step); wait for background services (Dev Server, etc.) with process.wait(pid, { matchText: 'Local:' }) matching the readiness string — never use api.wait(ms) to sleep blindly.`,
    [
      a('create', 'process.create({ command, args?, cwd?, env? })', 'Create a process task', 'cwd must be inside an accessible directory; does not run after creation.', `const p = await api.process.create({ command: 'python', args: ['main.py'], cwd: 'D:/work' })`),
      a('start', 'process.start(process_id)', 'Start the process', 'Returns pid and running.', `await api.process.start(p.process_id)`),
      a('run', 'process.run({ command, args?, cwd?, env?, timeoutMs?, cleanup? })', 'One-shot short command and wait for completion', 'For short commands finishing within 10 seconds: creates, starts, waits, returns output, and cleans up automatically. Exceeding execute\'s 15s gets cut by the outer layer with only "execution timeout"; use create + start + wait/output for long tasks.', `const r = await api.process.run({ command: 'npx', args: ['tsc'], cwd: 'pelican-bike-3d' })`, { trap: 'Do not use process.run for dev servers / long builds; it will be cut at execute timeout. Use process.create + start, then process.wait(pid, { matchText })' }),
      a('wait', 'process.wait(process_id, { timeoutMs?, matchText? }?)', 'Event-driven wait for exit or readiness', 'Millisecond-accurate wakeup, no blind waits; matchText matches output (for background services like DevServer: returns once ready while the service keeps running).', `const w = await api.process.wait(p.process_id, { timeoutMs: 30000 })`),
      a('status', 'process.status(process_id)', 'Check process status', 'Returns running / exitCode.', `const st = await api.process.status(p.process_id)`),
      a('output', 'process.output(process_id, { offset?, reset? }?)', 'Read stdout and stderr', 'Supports incremental reads (continue with offset); fetch long output in chunks, not all at once.', `const out = await api.process.output(p.process_id)`),
      a('stop', 'process.stop(process_id, { timeoutMs?, force? }?)', 'Stop the process', 'Graceful first, then force; force may lose unsaved content.', `await api.process.stop(p.process_id, { force: true })`),
      a('list', 'process.list()', 'List process tasks', 'Returns all tasks this agent has access to.', `const all = await api.process.list()`),
      a('get', 'process.get(process_id)', 'Process details', 'Returns command, args, cwd, status, exit code.', `const one = await api.process.get(p.process_id)`),
      a('delete', 'process.delete(process_id)', 'Destroy a process task', 'Running ones are force-killed then deleted; cleans the record only, does not affect persisted artifacts.', `await api.process.delete(p.process_id)`),
    ],
  ),
  g(
    'mcp',
    'MCP servers',
    'Connect to MCP servers mounted for this Agent (stdio / Streamable HTTP): list tools, call tools, read resources, get prompts.',
    `Work-layer fixed capability, unavailable in the role layer. The server list is mcp.json in this agent\'s own directory
(absolute path via the \`mcp\` entry of \`api.pathlist()\`), also editable visually under "Agent settings → MCP";
connections are reused by the host — do not spawn child processes yourself (that is process.*).
When only one server is configured, server may be omitted; with multiple servers you must specify explicitly — a wrong id errors immediately and lists existing ids,
never silently falls back. List-type calls return \`{ ok, server, items }\`; action-type calls return \`{ ok, server, result }\`.
Unsupported capabilities (e.g. resources on a tools-only server) return a clear capability hint before sending the request.
Tool lists are not cached: every tools() asks the server fresh (hot updates appear next round);
stdio servers often need >1s cold start (longer with npx), default timeout 60s — you can ping first to warm up.
Receipts show only server id / name / transport, never secrets in env / headers.
When no server is configured, explicitly returns ok:false (not an empty list): configure mcp.json first, do not retry repeatedly.`,
    [
      a('servers', 'mcp.servers()', 'List MCP servers configured for this Agent', 'Returns \`{ ok, items: [{ id, name, transport }] }\`, no secrets; ok:false with a setup hint when none configured.', `const { items } = await api.mcp.servers()`),
      a('tools', 'mcp.tools(server?)', 'List server tools and their JSON Schemas', 'Returns \`{ ok, server, items: [{ name, description, inputSchema }] }\`; auto-paginates up to 5 pages; use name with mcp.call.', `const { items } = await api.mcp.tools('filesystem')`),
      a('call', 'mcp.call(server, tool, args?) | mcp.call({ server, tool, arguments })', 'Call a tool on a server', 'args is the tool\'s arguments object. Returns \`{ ok, server, tool, result }\` (result is MCP content / structuredContent); when the tool reports isError returns \`ok:false\` with error text in error, raw packet in result, and available tool names in hint.', `const r = await api.mcp.call('filesystem', 'read_file', { path: 'D:/a.txt' })`),
      a('resources', 'mcp.resources(server?)', 'List resources exposed by a server', 'Returns \`{ ok, server, items: [{ uri, name, description, mimeType }] }\`; unsupported capability errors clearly; read content with readResource.', `const { items } = await api.mcp.resources()`),
      a('readResource', 'mcp.readResource(server, uri) | mcp.readResource({ server, uri })', 'Read one resource', 'uri verbatim from resources(); returns \`{ ok, server, result: { contents } }\`.', `const r = await api.mcp.readResource('filesystem', 'file:///D:/a.txt')`),
      a('prompts', 'mcp.prompts(server?)', 'List prompt templates exposed by a server', 'Returns \`{ ok, server, items: [{ name, description, arguments }] }\`; get a template with mcp.prompt.', `const { items } = await api.mcp.prompts()`),
      a('prompt', 'mcp.prompt(server, name, args?) | mcp.prompt({ server, name, arguments })', 'Get a prompt template', 'Fill args per the template\'s arguments; returns \`{ ok, server, result: { description, messages } }\` — you decide whether to follow it.', `const p = await api.mcp.prompt('memory', 'summarize', { topic: 'this week' })`),
      a('ping', 'mcp.ping(server?)', 'Health check and handshake', 'First call auto-initializes (stdio cold start may exceed 1s, default timeout 60s); nonexistent server errors rather than faking success.', `await api.mcp.ping('filesystem')`),
      a('close', 'mcp.close(server?)', 'Close connection to a server', 'Returns \`{ ok, server, result: { closed } }\`; closed:false means there was no connection in the pool. Next call handshakes again.', `await api.mcp.close('filesystem')`),
      a('raw', 'mcp.raw(server, method, params?) | mcp.raw({ server, method, params })', 'Escape hatch: send a raw JSON-RPC call', 'Fallback when the wrapper has issues, e.g. \`tools/list\`, \`tools/call\`, \`resources/read\`; returns \`{ ok, server, result }\` with the raw JSON-RPC result. Cannot use initialize or notifications/ (breaks connection state).', `const r = await api.mcp.raw('filesystem', 'tools/list', {})`),
    ],
  ),
  g(
    'classroom',
    'Classroom',
    'Classroom domain: course schema, timeline verb table (verbs), component and animation library (components / animations), sound library (sounds), static check, custom registration.',
    `Classroom domain. Before writing courseware must call schema() to align the course structure (action list field is actions, not beats); two animation tables are strictly separate:
- action.verb: verbs scheduled one by one on the timeline (show/hide / emphasis / motion / animation), whitelist classroom.verbs();
- data-anim="name": entrance animation played once when a scene mounts, not timeline-controlled, list classroom.animations();
- Sound library classroom.sounds(): built-in WebAudio synthesized sounds + doc-design/classroom-sound--*.tsx external sounds, optional accents in visual.params.sfx or scene.sfx;
- Classroom plays continuously like video: no checkpoints, no quizzes, no click-to-continue interaction; before each speak, first present the visual content with visual (blocking:true or wait if needed), then speak;
- Classroom files are files/classrooms/*.lesson.xml: serialize course with classroom.xml(course), then files.write; parse with classroom.parse(xml). node.create("classroom") is retired — use file + data.viewer:"classroom";
- Before delivery after writing XML, re-check with classroom.check({ xml }) (XML syntax + structure audit together);
- If components, animations, or sounds cannot express a scene, registerComponent / registerAnimation / registerSound writes external TSX template files.`,
    [
      a('schema', 'classroom.schema()', 'Full course structure contract (read before writing courseware)', 'Full fields and blocking defaults for LessonCourse / LessonScene / three action kinds (speak / visual / wait), 1920×1080 layout constants and preset stage classes, controlled element id / data-hidden semantics, and a minimal complete course example (including opening intro and closing wrap-up). Action list field is actions, not beats.', "const s = await api.classroom.schema()", { trap: 'Action list field is actions, not beats; rhythm animations may only use action.verb (verbs()); data-anim is a separate entrance table' }),
      a('xml', 'classroom.xml(course)', 'Serialize course into .lesson.xml text', 'Outputs stable, hand-editable lesson / scene / board / actions tags; after getting xml, use files.write to @files/classrooms/<name>.lesson.xml, then create a file node (viewer:"classroom").', 'const { xml } = await api.classroom.xml(course)'),
      a('parse', 'classroom.parse({ xml })', 'Parse .lesson.xml back to course and audit', 'Uses the same parser as file reading; returns course / warnings / audit. Parse before editing XML to avoid building on broken structure.', 'const r = await api.classroom.parse({ xml })'),
      a('check', 'classroom.check({ xml }) or ({ target })', 'Static audit of courseware (no rendering)', 'Checks XML syntax, verb whitelist, target vs element id matching, data-hidden deadlocks, sound names, and scenes without animation; pass XML for new classrooms, target for old nodes.', 'const r = await api.classroom.check({ xml })'),
      a('verbs', 'classroom.verbs()', 'action.verb timeline verb whitelist', 'Returns two tables: state (11 state verbs such as appear / highlight / move / dimOthers) and anime (animation verbs such as riseIn / popIn / unfold / stamp / shimmer / spotlight / ripple), with one-line usage each. Show/hide, emphasis, and motion in narration rhythm may only come from here; data-anim is another table (animations()).', 'const v = await api.classroom.verbs()'),
      a('components', 'classroom.components({ source?, query?, tag?, detail? }?)', 'Query available teaching components (lightweight list by default)', 'By default returns only tag / name / description / category, not full example — 31 full examples would push receipts past 32k. Pick 3–5 by query first, then { tag: "ui-formula" } for that component\'s full example and defaultProps; detail:true returns everything.', 'const list = await api.classroom.components({ query: "formula" })\nconst one = await api.classroom.components({ tag: "ui-formula" })'),
      a('animations', 'classroom.animations({ source?, query? }?)', 'Query data-anim entrance animation table', 'Returns all available data-anim animations (played once on scene mount, not timeline-controlled) with name, category, recommended sound, and mount example. Note: this is not the action.verb whitelist (that is verbs()).', 'const r = await api.classroom.animations()'),
      a('sounds', 'classroom.sounds({ category?, query? }?)', 'Query classroom sound library (built-in + external TSX sounds)', 'Returns real-time synthesized sound names, labels, categories (transition|accent|rhythm|feedback), descriptions, and recommended usage; external sounds come from doc-design/classroom-sound--*.tsx. Reference in visual.params.sfx or scene.sfx; pass none to turn off built-in sound.', "const s = await api.classroom.sounds()"),
      a('registerComponent', 'classroom.registerComponent({ tag, name, description, source?, defaultProps?, example? })', 'Register a custom teaching component (writes an external TSX file)', 'tag must start with ui- or x-; creates users/{uid}/doc-design/classroom-component--{tag}.tsx template and hot-reloads. Default template generates a JSX component; to write a full React component pass source (TSX, export default { kind:\'classroom-component\', ..., component(props) { return <div>...</div> } }).', `await api.classroom.registerComponent({ tag: 'ui-experiment', name: 'Experiment card', description: 'Show apparatus and reaction', source: '...' })`),
      a('registerAnimation', 'classroom.registerAnimation({ verb, name, description, keyframes?, duration?, easing?, source? })', 'Register a custom animation (writes an external TSX file)', 'verb is the animation verb; creates doc-design/classroom-animation--<verb>.tsx template. keyframes is an anime.js keyframe object or array; pass source for complete TSX.', `await api.classroom.registerAnimation({ verb: 'spiralZoom', name: 'Spiral focus', description: 'Quick zoom focus with slight rotation', keyframes: { scale: [0.3, 1], rotate: [-45, 0], opacity: [0, 1] }, duration: 600 })`),
      a('registerSound', 'classroom.registerSound({ name, label, description, category?, mood?, use?, source?, defaultDuration? })', 'Register a custom sound (writes an external TSX file)', 'Creates doc-design/classroom-sound--<name>.tsx template. Sound files write WebAudio with play(v, kit): kit.tone({ f, d, peak, type, at, f2, wet }) / kit.noise({ filter, f, d, peak, at, f2, wet }); hot-reloads after saving.', `await api.classroom.registerSound({ name: 'wood-chime', label: 'Wood chime', description: 'Short woody positive feedback', category: 'feedback', use: 'Correct multiple choice' })`),
      a('unregister', 'classroom.unregister({ kind, id })', 'Unregister an external item', 'kind = component / animation / sound; deletes only the external TSX file under doc-design/; built-in items cannot be deleted.', `await api.classroom.unregister({ kind: 'sound', id: 'wood-chime' })`),
    ],
  ),
  g(
    'design',
    'Document design & layout',
    'Query and manage document layout recipe components (component.list / get / register / update / delete).',
    `Document design domain. Prefer \`\`\`component blocks for structured teaching cards. Before using a component, dynamically fetch the registered list with api.design.component.list();
to inspect a component tag structure, available slots (#slot), or attributes, call api.design.component.get(id or tag);
to create a new layout recipe call register / update / delete.`,
    [
      a('component.list', 'design.component.list({ query?, source? }?)', 'List registered layout recipe components', 'Exposes only id, tag, name, and a short description to save tokens; supports query filtering and source (builtin/external). Also works as design.componet.list.', "const res = await api.design.component.list()"),
      a('component.get', 'design.component.get(idOrTag)', 'Get detailed component signature and slots; returns { ok, component } — read fields under res.component, not top-level', 'Returns { ok, component }; component carries tag, name, description, slots, attrs, markdown, math, example, and file. example is ready to copy: it is wrapped in a `component` code fence. markdown lists fields parsed as Markdown; math lists fields rendered as LaTeX; undeclared fields are plain text. External component file points to a TSX file under doc-design/. Also works as design.componet.get.', "const res = await api.design.component.get('Notice'); const c = res.component"),
      a('component.register', 'design.component.register({ tag, name, description, markdown?, math?, source?, example?, slots?, attrs? })', 'Register a new layout recipe component (writes external TSX file)', 'Creates users/{uid}/doc-design/doc-component--{id}.tsx template and hot-reloads; does not write localStorage. markdown / math explicitly declare which slots or attributes take part in Markdown / formula rendering. The default template generates a JSX component in React; pass source for a full custom component (TSX, export default { kind:\'doc-component\', ..., component(props) { return <div>...</div> } }). Also works as design.componet.register.', "const res = await api.design.component.register({ tag: 'Notice', name: 'Notice card', description: 'Highlight an important note', markdown: ['describe'], source: '...' })"),
      a('component.update', 'design.component.update({ id, name?, tag?, description?, markdown?, math?, source?, example?, slots?, attrs? })', 'Update an externally registered layout component', 'Updates the TSX file under doc-design/ and hot-reloads; built-in components cannot be modified. markdown / math adjust which fields take part in Markdown / formula rendering. Custom components must pass source (full TSX source). Also works as design.componet.update.', "const res = await api.design.component.update({ id: 'c-custom-1', markdown: ['describe', 'item'] })"),
      a('component.delete', 'design.component.delete(id)', 'Delete an externally registered layout component', 'Deletes the TSX file under doc-design/ by id; built-in components are protected and cannot be deleted. Also works as design.componet.delete.', "const res = await api.design.component.delete('c-custom-1')"),
    ],
  ),

  g(
    'agent',
    'Agent directory',
    'Shared by role: read-only api.agent.list() returns registered agents\' id / name / bio.',
    `When you need to know which agents exist and what each handles, call list first; returns all currently registered agents (built-in + free chat + external).
Read-only: cannot rename, create, or delete agents.`,
    [
      a('list', 'agent.list()', 'List registered agents', 'Returns { agents: [{ id, name, bio }], count }; all registered agents (built-in + free chat + external), built-in first, external after.', `const { agents } = await api.agent.list()`),
    ],
  ),

  g(
    'agentAdmin',
    'External agent administration',
    'Work-exclusive, for NuwaTurtle dispatch: create / read / update / delete external agents (name, bio, avatar, prompts, API additions, workflows, model). Unavailable in the role layer.',
    `Operates only on external agents under users/; built-in ids are always rejected. A newly created external Agent is a blank base: the shared role / work execution base and intrinsic APIs remain, everything else (prompts, APIs, workflows) is written here.
\`avatar\` accepts an existing avatar id, a path relative to the external directory, or \`data:image/...;base64,\` (automatically saved into that agent\'s assets/).
\`prompts\` each item { id?, name, layer: 'role'|'work', content }; \`content\` must be wrapped in an XML root tag: role layer \`<role_prompt>…</role_prompt>\`, work layer \`<work_prompt>…</work_prompt>\`, no text outside the root. Writing prompts must follow the "NuwaTurtle prompt authoring spec" in this work prompt: role only identity / duties / communication / escalation, work only inputs / steps / artifacts / constraints / acceptance; do not rewrite the execution base, do not invent APIs, do not copy built-in role text verbatim. \`apiAdditions\` each item { layer, group }; \`workflowDefs\` uses the workflow definition structure.
Deletion is irreversible (removes the whole directory including prompts and avatar); must pass \`confirm: true\` only after explicit user consent. Always \`get\` back to verify after changes.`,
    [
      a('list', 'agentAdmin.list()', 'List all external agents', 'Returns { agents: [{ id, name, bio, avatar, promptCount, apiAdditionCount, workflowCount }], count }; external only, no built-in.', `const { agents } = await api.agentAdmin.list()`),
      a('get', 'agentAdmin.get(id)', 'Read an external agent\'s full config', 'Returns { ok, agent } or { ok:false, error }; agent has id / name / bio / avatar / prompts / apiAdditions / workflowDefs / providerId / model / effort.', `const r = await api.agentAdmin.get('study-buddy')`),
      a('create', 'agentAdmin.create({ name, bio?, avatar?, prompts?, apiAdditions?, workflowDefs?, providerId?, model?, effort? })', 'Create an external agent', 'name required; directory id is derived safely from the name with dedupe. Returns { ok, agent } after writing. Created as a blank base — pass other config explicitly.', `const r = await api.agentAdmin.create({
  name: 'Paper assistant',
  bio: 'Help me read papers and summarize methods and experiments.',
  prompts: [{ name: 'Domain standard', layer: 'role', content: 'Verify against the original paper first; do not treat second-hand blogs as conclusions.' }],
  apiAdditions: [{ layer: 'work', group: 'files' }],
})`),
      a('update', 'agentAdmin.update(id, patch)', 'Update an external agent\'s config', 'patch may contain name / bio / avatar / prompts / apiAdditions / workflowDefs / providerId / model / effort; overwrites only given fields. Name, bio, avatar sync to agent.json in the external directory; the rest to profile.', `await api.agentAdmin.update('study-buddy', { bio: 'New bio', prompts: [{ name: 'Role', layer: 'role', content: '...' }] })`),
      a('remove', 'agentAdmin.remove({ id, confirm: true })', 'Delete an external agent', 'Deletes the whole directory (agent.json / prompts / assets), irreversible. confirm must be true, and only after explicit user consent.', `await api.agentAdmin.remove({ id: 'study-buddy', confirm: true })`, { trap: 'Irreversible; never call without explicit user consent; built-in ids are rejected' }),
    ],
  ),

  g(
    'work',
    'Work sessions',
    'Role-exclusive: list / status / stop / create / kill / send. Dispatch heavy work to an independent work session; role owns only the interface and delivery.',
    `work is the role\'s working layer: each work session has its own context and system prompt, no persona, never faces the user directly.
A role owns multiple work sessions, and a work connects only to the one role that created it. When work finishes, it must return results via api.host.send;
the role decides what to tell the user / other agents after receiving a Work channel message.
Creating a new work re-reads materials from an empty context and re-freezes prompts; for continuable tasks first list existing work, do not open duplicates.
status returns execute titles from the trace and the current task list (with flags), not tool args or outputs; to add context to work use send, don\'t reconstruct from status.`,
    [
      a('list', 'work.list()', 'List work sessions of this role', 'Returns { works: [{ id, name, nodeId?, status, runs, runtimeMs, createdAt, lastActiveAt }] }; nodeId is the currently bound node (absent if unbound). Lists only this role\'s own work. id is the unique address key; name is display only.', `const { works } = await api.work.list()`),
      a('status', 'work.status(id)', 'Inspect a work\'s status, current task, and recent trace', 'Returns { id, name, status, running, queued, runs, runtimeMs, createdAt, lastActiveAt, contextTokens, usageTotals?, execCount, execFailedCount?, recentExecutes: [{ at, title, endedAt?, durationMs?, ok? }], task?, lastDelivery?, lastIssue? }. running is live run state; queued is the count of task messages waiting for the next turn boundary. task has title / status(open|submitted) / todos (index, title, description, flag, comment) and source; absent when no task. contextTokens is the current context window only; usageTotals is cumulative inputTokens/outputTokens/cacheReadTokens/cacheMissTokens/requests across runs (includes the live run). recentExecutes holds the latest 50 execute calls with wall-clock start/end/duration; execCount / execFailedCount are the full cumulative counts.', `const s = await api.work.status("8f3a…")
const done = s.task?.todos.filter((t) => t.flag).length ?? 0`, { trap: 'status is not a transcript: you cannot see work\'s intermediate output, only status, runs, duration, execute titles, and task list; the argument is id, not display name' }),
      a('stop', 'work.stop(id)', 'Force-stop the current work round', 'Aborts the running round and keeps the work context; later work.send can continue.', `await api.work.stop("8f3a…")`),
      a('create', 'work.create({ name?, nodeId? })', 'Create a work session', 'name is display only and optional (defaults to work-N); nodeId is usually attached by the host as the current node, can also be specified. Success receipt { ok:true, id, workId, name, addressable:true, createdAt } means the work is already in work.list() and immediately addressable; if persistence failed it returns ok:false, code:WORK_CREATE_FAILED (do not assume success). The id in the receipt is the permanent address key for status / send / stop / kill.', `const w = await api.work.create({ name: "research-1", nodeId: "b9d4…" })
// always use w.id afterward, not w.name`, { trap: 'List first for existing work that can continue; a new one re-reads materials from empty context, do not open new sessions for small tasks; remember the receipt id in api.tmp' }),
      a('kill', 'work.kill(id)', 'Delete a work session', 'Aborts the current round, then deletes the session and context together; irreversible.', `await api.work.kill("8f3a…")`, { trap: 'kill deletes, not stops; use stop if you want to keep the context for continuation. Argument is id' }),
      a('send', 'work.send({ id, text?, refMessageIds?, messageId?, workflow?, history? })', 'Send work a task, follow-up, or workflow', 'Take id from work.list() or work.create receipt (`workId` too; pass verbatim — not the display name). text is the full task; refMessageIds/messageId references an inbound message (or envelope id) for verbatim text + attachments. If refMessageIds/messageId is omitted, the latest user/group inbound is auto-attached and the receipt carries `autoRefMessageId`. history is an optional prior-context digest (earlier events, deliveries, ids) rendered in `<prior_context>`. The inbound body carries `[dispatchedAt ISO]` and each referenced message its `sentAt`; receipts carry `at` (and create carries `createdAt`). `mode: started|queued` is output only (never an input): started = idle work began this round; queued = work was already running and this message waits for the next turn boundary. A successful kind:delivery host.send auto-submits the open task (receipt `taskAutoSubmitted:true`). workflow takes { id, params }: work builds the task automatically; params with defaults may be omitted. If an open task blocks a workflow, the error states the next role action — role has no api.task, so send a plain follow-up asking work to submit, or wait. Work\'s live progress is rendered automatically by the chat UI — do not write status into outward `text`.', `await api.work.send({ id: "8f3a…", text: "Continue", history: "Earlier round delivered node dc9714c5; learner asked for a feedback pass." })`, { trap: 'WORK_NOT_FOUND means this id is not in the live ledger: call work.list(); if work.create just returned ok:true, retry with the same returned id — never create a replacement or pass a display name. For feedback/retrospective/follow-up dispatches to a new work, include `history` rather than making the work ask back.' }),
    ],
  ),

  g(
    'chat',
    'Channel chat',
    'Role-exclusive: chat.send sends messages to user / Agent / Work / group channels with attachments; in group, @ only copies context, mention is the sole activation switch, cc is the copy list. suggest offers clickable next-step suggestions in the user\'s voice.',
    `All outward messages from a role go through channels: user (user DM), agent (other role DM), group (group chat), work (own work).
Each inbound message is annotated by the host with source and timestamp; chat.send\'s text is the only outward content field, not a thinking process.
Brief / detailed in one message: for deliverable completion notices, separate with a line \`---\` in text: before it a one-sentence casual completion notice, after it specific changes, index names / identifiers, technical details, and verification. The chat UI shows only the part before the separator by default; users expand. Use only when the user\'s goal is an extra deliverable; not for ordinary Q&A, greetings, or progress updates; when sending to work the full \`text\` goes to work.
Always reply on the channel of the latest inbound message: user → user; agent → agent (to = target role id); group → group.
In group chat @ no longer activates any agent: \`text\` may @ multiple people (only those actually involved, no broadcasts); @ only copies the message into the mentioned person\'s context.
Reporting and copying must be separate: when done report directly to the user (group \`text\` includes \`@User \`, DM uses user channel), not relayed through the delegating role; then copy the same conclusion to the delegating role for alignment. Copying only lets them see it — no activation, no new round.
Three group-chat forms:
1. Report to user only: \`text\` starts with \`@User \`, omit \`to\` / \`cc\` / \`mention\` → top-level main post.
2. Report + copy delegator: \`text\` includes both \`@User \` and \`@Delegator \`, set \`cc:["delegatorRoleId"]\`, no \`mention\` → @User determines the main post; delegator only syncs context.
3. Copy only (not for the user): \`text\` starts with \`@Delegator \`, set \`cc:["delegatorRoleId"]\`, no \`@User\`, no \`mention\` → follows the current active comment thread, or top-level if none.
To activate a role, you must pass the single \`mention: "<role id>"\`, and the target must also be \`@Name \`-mentioned in \`text\`; one message can have only one mention, and the mentioned agent starts a round. Dispatch with mention opens a new task thread or continues the current one; floors have no explicit field — routing is automatic via @User / mention / current thread. The leading @ in a user message is parsed into mention by the host automatically; agent-sent group messages cannot rely on @ itself to wake anyone. Legacy \`to\` in group is compatible as mention; write mention explicitly in new code.
Work status not in body: work running / paused / stopped status is rendered automatically by the chat UI under the corresponding agent\'s last message; do not write \`[title](work: id)\`, work id, status line, or progress line into \`text\`.
suggest (next-step suggestions): only on user / group outward messages, up to 4, each ≤60 chars; the UI hangs them below the message bubble. Clicking fills the user\'s sentence into the input box and sends it back to you on the current message channel, so each must be what the user would say (e.g. "Organize this chapter\'s key points into an outline", "Continue to the next section"), not your reply, a self-Q&A, or a summary; if unsure what the user wants next, leave empty — do not pad.
chat.send to work channel is equivalent to work.send; to user channel omit to.
DM-source report + copy (only when the task was delegated by another role): report to user via user channel first; send the same conclusion to the delegating role via agent channel \`to="delegatorRoleId"\` + \`silent:true\` without @User or mention — do not make the delegator relay for you.
silent:true for progress reports: only agent / group channels, and must have a target role; the message enters the other side\'s channel log and context but does not start a round. Do not use silent for ordinary replies or the other side won\'t respond; silent cannot combine with mention.
deliveryFrom: pass a message id to forward the full structured delivery ledger snapshot (files + sources) of that message as of now with this message; not incremental, not merged with the current ledger. Work ledger accumulates per work session; role ledger per current round; the Work delivery message id is in the source metadata — use it when the role forwards to group/DM, do not recopy files / sources.
A successful chat.send returns \`{ ok:true, channel, id, to?, mention? }\`; after ok:true never send the same message twice; on failure correct per error.
Put large results (research originals, logs, JSON) in \`extra:{title,text}\`, not in \`text\` — users can expand them.`,
    [
      a('send', 'chat.send({ channel, to?, cc?, mention?, text, title?, tags?, suggest?, messageId?, deliveryFrom?, attachments?, extra?, final?, silent? })', 'Send a message to the specified channel', 'channel is user / agent / work / group; agent needs to=role id, work needs to=work session id (not display name); in group to is compatible as the single mention; cc is the copy list (string[], multiple allowed, \`text\` must @Name each one — no activation, no new round); to actually activate a role use only the single mention="role id" (only one, and \`text\` must @ the same name). Group three forms: ①user only = \`text\` starts \`@User \`, no to/cc/mention, top-level main post; ②report+copy delegator = \`text\` @User and @Delegator, set cc, no mention, top-level main post, delegator enters context only; ③copy only = \`text\` @Delegator, set cc, no @User, no mention, follows current active thread or top-level if none. silent:true only agent / group, context only, no activation, cannot combine with mention; DM-source first reports via user channel, then agent channel to="delegatorRoleId" + silent:true to copy; final:true marks this as the final outward reply of this round — the host won\'t auto-send the round-end text after a success receipt; do not add to intermediate receipts / progress / discussion, and it only means the round is finished, unrelated to deliveryFrom\'s ledger and not indicating deliverables; title is a short card header, optional, hard limit 10 chars (truncated): when one agent sends multiple messages in a row the UI stacks them as cards, header prefers title, else 01 / 02 index; it is an index only, not a substitute for body. tags is an optional string[] of visible labels on the bubble — habitually pass 1–5 concise tags in the user\'s language (each ≤16 chars, leading # stripped, deduped, truncated) naming the message type and topic, e.g. ["回复","极限"] or ["进度","资料整理"]; not a sentence and not a substitute for body. suggest is next-step suggestions (user voice): user / group messages only, up to 4, each ≤60 chars; UI hangs below the bubble; clicking fills the input box and sends back on the same channel. Write what the user would say, not your reply or summary; leave empty if unsure. text is the only outward content field; deliverable completion notices may use a line `---`: casual one-liner before, detailed changes / index names / identifiers / technical details after; UI shows only the short sentence by default, expandable; do not use for ordinary conversation. attachments may carry images/files: plain strings (moji:static refs, @files paths, or http(s) image URLs) or \`{ image|file, name? }\` objects; external image links are downloaded and rehosted, max 4. messageId may reference a user message in the current role conversation (envelope id after the channel header id: also works); UI shows a quote bar above the message that jumps back on click; the round\'s delivery ledger is attached automatically to user / group bubbles — do not hand-write deliveryFrom just for display; use \`deliveryFrom\` only to forward the full ledger snapshot (files + sources, not incremental) of a source message: work ledger accumulates per work session, role ledger per current round; if the given id carries no ledger the message still sends with a warning instead of failing, listing available ledger ids — omit \`deliveryFrom\` to fall back to this turn\'s ledger. extra={title?,text,format?} holds logs / raw results / long JSON outside \`text\`, folded in the UI. Return includes at least ok; on success channel and message id, plus deliveryAccepted { attached, files, sources, fromMissing? } for the ledger actually attached to this bubble (attached:false + warning when deliveryFrom pointed at a ledger-less source); to is the actual delivery role; mention is the actually activated target.', `await api.chat.send({ channel: "group", mention: "researcher", title: "Verify sources", tags: ["核验", "资料来源"], text: "@Researcher Three sources verified.\\n---\\n1. Official site text supports...\\n2. The second source conflicts with the official statement...\\n3. Citation locations: ...", extra: { title: "Sources to check", text: sourceList }, suggest: ["Organize these three sources into a table", "Verify the next batch of sources"] })`, { trap: 'Tasks from group chat must not use DM delegation; only tasks started by the user in DM go through the agent channel. @ / cc are copy only and do not start anyone; activation requires the single mention. silent is not "do not send": it enters context only without activation — do not use in ordinary replies. `---` is only for deliverable completion notices; do not hide ordinary conclusions in the detailed part. Add final:true only when the round truly ends; a round may have receipts or progress first, and only the last final reply gets final. suggest only for user/group and must be in user voice; it does not execute for you — clicking sends it back as a user message.' }),
    ],
  ),

  g(
    'host',
    'Host delivery',
    'Work-exclusive: host.send returns the task result to the owning role.',
    `work never faces the user directly and cannot message other roles; this is its only return channel.
Deliver with clear conclusion, artifact locations, and what was not done; the role speaks outward after receiving it.
Deliverables and text are one: if there are files / sources put them in the same \`host.send\` \`delivery\`; the host attaches the ledger to the message and appends "[Delivery list]" to the body so the role knows it can forward with \`deliveryFrom\`. Do not register delivery separately.
If host.send was not called before the round ends, the host auto-returns the last body segment marked auto as a role fallback.`,
    [
      a('send', 'host.send({ text, kind?, internalNotes?, handoff?, delivery?, messageId?, extra? })', 'Return the result (delivery, discuss, or handoff) to the owning role (optionally with ledger)', 'text is the conclusion for the role (only conclusion + artifact locations + unfinished items/gaps; put raw logs / long JSON in extra); delivery is fixed as { files?: [{ path, title?, action?: created|updated|deleted, note?, goalId? }], sources?: [{ title, url }] }, returned with the text; title is display-only (optional; teaching docs resolve node titles automatically), path alone identifies the target; wrong fields are rejected (`DELIVERY_SCHEMA_INVALID`); multiple calls in a work session accumulate and dedupe by path / URL; if you created, updated, or deleted any node (doc / file / exam / classroom / superdoc — a doc node counts as a file artifact) or cite any source, you MUST pass delivery in the final kind:"delivery" host.send; omit it only when the reply has no artifact and no source (an empty ledger is ignored, not a substitute). The receipt echoes deliveryAccepted { attached, files, sources, autoAddedFiles?, deduped?, missingNodeWrites? }; created/updated node artifacts (including source file nodes) omitted from delivery.files are auto-added in the same call when resolvable (check autoAddedFiles; no need to resend host.send), and resending paths already in the ledger re-attaches the existing entries (deduped:true) so the message stays forwardable. Only unresolved/deleted node writes still return missingNodeWrites + warnings. `path` is a real path only — no nodeId field, no data-tree title path, no bare uuid, no type suffixes (`/teaching`, `/exam`), no `@workspace` / `@workspaces`: ① teaching document: `@docs/<nodeId>`; ② goal file: its actual receipt path (`@files/<file>`; superdocs `.sdoc.html`, classrooms `.lesson.xml`, exams `.exam.xml`, record HTML use their real file paths) or `@goal/<file>` under the goal root; ③ external file outside the goal: a full absolute path (e.g. `C:/Users/…/report.pdf`). The content browser decides how to open the target from the path; wrong path / deleted target / missing disk file degrades to non-clickable plain text, so better omit a row than guess. Each sources item needs title and a full http(s) URL (pass [] when there are no external sources, never invent). messageId may reference the task message from the role; extra={title?,text,format?} holds raw data / long logs. kind: "delivery" (default, closes the task) / "discuss" (align before continuing, does not count as delivery) / "handoff" (missing capability; requires handoff: { missingCapability, suggestedRole?, expectedResult? }; the role fills the gap and comes back with new conditions); internalNotes carries context for the role only (never shown to the user). Recipient is fixed to the role that created this work.', `await api.host.send({ text: "Research complete: conclusions in @files/brief.md.", delivery: { files: [{ path: "@files/brief.md", action: "created" }], sources: [{ title: "Official docs", url: "https://example.com/spec" }] }, extra: { title: "Raw sources", text: rawNotes } })`, { trap: 'delivery only accepts files / sources object arrays, not strings or Markdown; paths must be real paths — teaching docs use @docs/<nodeId>, files use their receipt path (@files/... / absolute); title is display-only and never resolves the target — never send nodeId or use title as a path; pass sources: [] when there are no external sources, never invent URLs; unresolvable paths degrade to plain text. thisCall in the receipt is this call\'s diff; cumulative (and legacy files / sources) is the work-session cumulative value; deliveryAccepted echoes attached/files/sources (plus autoAddedFiles when omitted node writes were auto-included, deduped:true when re-sending existing ledger entries re-attached them, and missingNodeWrites + warnings only for unresolved writes); each message attaches this diff (or the re-attached existing entries when deduped), never re-reporting unrelated historical files as new.' }),
    ],
  ),

  g(
    'setting',
    'Application settings',
    'Role & work: list / search registered setting modules and change app settings (api.setting.list / search / set).',
    `Every configurable app setting is registered in the setting center under a stable id; a module declares its option fields, current values, and a form component.
Always list or search first, then set by the stable id — never guess ids or option keys.
setting.list returns all modules with their signature (option keys + types) and current values.
setting.search runs a regular expression over id / title / description / field names / descriptions / option labels.
setting.set(id, options, description?) validates options against the module schema, posts an interactive setting bubble into the current chat channel (group or DM, mirroring the newest inbound message), waits ~500 ms so the user can see the change appear, then applies it and updates the bubble. Always pass a short description of what changed and why — it is shown on the bubble; the user may also adjust values directly in the bubble form. The call resolves after the setting has been applied.`,
    [
      a('list', 'setting.list()', 'List registered setting modules, their callable signatures and current values', 'Returns { ok, modules: [{ id, title, description, signature, fields, current }] }; fields lists each option key / type / label / description (and select options or min..max); signature is the exact api.setting.set call shape for that module. Call this before setting anything.', `const { modules } = await api.setting.list()
// modules[0].signature → api.setting.set("appearance.theme", { theme?: "system" | "light" | ... })`, { trap: 'ids are stable identifiers like "notify.agent", not titles; copy them from here, never translate or invent.' }),
      a('search', 'setting.search(pattern)', 'Regex search setting modules (id / title / description / field text)', 'pattern is a regular expression (case-insensitive), matched against module id, title, description, and every field key / label / description / option label / value. Returns { ok, modules } in the same shape as list. Use it when you only know what the setting is about (e.g. "主题|配色").', `const { modules } = await api.setting.search("主题|配色")`),
      a('set', 'setting.set(id, options, description?)', 'Change a setting module; posts an interactive bubble in the current chat channel', 'id is the stable module id from list / search; options is an object of { optionKey: value } pairs matching the module schema (any subset of its fields); description is a short user-facing note about this change shown on the setting bubble (optional, defaults to the module title). The bubble (with the module form so the user can adjust it) is posted to the current channel — group if the newest inbound message came from group chat, otherwise the user DM — and the change is applied ~500 ms later after the bubble is visible; the call resolves once applied with { ok, id, applied, current } or { ok:false, error }.', `await api.setting.set("appearance.theme", { theme: "dark" }, "把界面换成深色主题")`, { trap: 'id and option keys are case-sensitive schema keys; invalid options fail without posting a bubble; the user sees and can re-adjust the bubbled form, so do not also chat.send the same settings summary.' }),
    ],
  ),

  g(
    'agentSchedule',
    'Agent scheduled starts',
    'Role layer ONLY: schedule this agent to start itself later (api.agentSchedule.list / create / cancel).',
    `定时启动：让当前智能体在将来的某个时间自动启动一次/多次。只能用 role 层设置；每个智能体的定时启动互相独立，归属于当前智能体。
- 每次启动必须提供启动目的 purpose（说明到点要做什么）；
- 两种模式任选其一：
  1. 间隔启动：count（启动次数）+ intervalMinutes（每隔多少分钟），可选 firstAt（首次启动时间，默认从现在起算一个间隔后）；
  2. 指定时间单次启动：at（ISO 时间 / 毫秒时间戳）或 date（YYYY-MM-DD）+ time（HH:mm）。
- 到点后，宿主会把 purpose 作为一条指令直接注入当前智能体的 role 层并开始一轮工作，不走聊天通道（不会产生用户消息或群聊消息）。
- 需要取消时用 agentSchedule.cancel(id)。`,
    [
      a('list', 'agentSchedule.list()', 'List this agent\'s own scheduled starts and their state', 'Returns { ok, agentId, schedules: [{ id, purpose, mode, count?, intervalMinutes?, at?, runs, nextAt, status, summary, lastError? }] }. Each agent only sees its own schedules.', `const { schedules } = await api.agentSchedule.list()`),
      a('create', 'agentSchedule.create({ purpose, mode?, count?, intervalMinutes?, firstAt?, at?, date?, time? })', 'Create a scheduled start for this agent', 'purpose is required (what to do when it fires). Interval mode: pass count (1..1000) + intervalMinutes (every N minutes), optional firstAt (ISO string / epoch ms); mode defaults to "interval" when at/date are absent. One-off mode: pass mode:"at" with at (ISO string / epoch ms) or date "YYYY-MM-DD" + time "HH:mm" (future local time). Returns { ok, schedule, summary, description } or { ok:false, error }.', `await api.agentSchedule.create({ purpose: "检查今日学习计划并给出提醒", count: 3, intervalMinutes: 60 })
await api.agentSchedule.create({ purpose: "整理本周错题", mode: "at", date: "2026-12-20", time: "09:00" })`, { trap: 'purpose is mandatory — a schedule without a purpose is rejected; at/date+time must be in the future; only the role layer can call this; it does not post any chat message until you later decide to notify.' }),
      a('cancel', 'agentSchedule.cancel(id)', 'Cancel an active scheduled start by id', 'id is the schedule id returned by create / list. Returns { ok, schedule, summary } or { ok:false, error }.', `await api.agentSchedule.cancel(schedule.id)`),
    ],
  ),

  /* ---------- Compat / internal: not in the Worker list ---------- */
]

/** full → doc index, shared by wrapApi, __help and the catalog */
const FULL_INDEX = new Map<string, ApiDoc>()
/** full → group index */
const GROUP_OF_FULL = new Map<string, ApiGroupDoc>()
for (const group of API_GROUPS) {
  for (const api of group.apis) {
    if (FULL_INDEX.has(api.full)) {
      throw new Error('[apiRegistry] Duplicate api registration: ' + api.full)
    }
    FULL_INDEX.set(api.full, api)
    GROUP_OF_FULL.set(api.full, group)
  }
}

/** One API's registration; absent means unregistered, and wrapApi blocks it */
export function apiDocOf(full: string): ApiDoc | null {
  return FULL_INDEX.get(full) ?? null
}

/** Which group one API belongs to */
export function apiGroupOf(full: string): ApiGroupDoc | null {
  return GROUP_OF_FULL.get(full) ?? null
}

/** Exposed groups (= all registered groups) */
export function exposedGroups(): ApiGroupDoc[] {
  return API_GROUPS
}

/** Worker API_NAMES: derived from the registry, no longer hand-copied */
export function exposedApiNames(): string[] {
  return API_GROUPS.flatMap((group) => group.apis.map((api) => api.full))
}

/* ---------- Rendering ---------- */

/**
 * Body of `api.__help()`.
 *
 * `mounted` gives the groups **actually assembled in this session**; absent means the full registry
 * (used by the settings-page catalog). It must be passed at runtime: otherwise unmounted exam /
 * browser groups would appear in the overview, and the model calling them would only get 'no such
 * api in the sandbox', mistaking a capability gap for a wrong name.
 */
export function renderRootHelp(mounted?: readonly string[]): string {
  const visible = mounted ? new Set([...mounted, 'core']) : null
  const lines = ['execute sandbox API set (look up groups first, then individual apis):', '']
  for (const group of API_GROUPS) {
    if (visible && group.key !== 'core' && !visible.has(group.key)) continue
    lines.push(
      group.key === 'core'
        ? '- Top-level functions — ' + group.label + ': ' + group.intro
        : '- api.' + group.key + ' — ' + group.label + ': ' + group.intro,
    )
  }
  if (visible) {
    const hidden = API_GROUPS.filter((group) => group.key !== 'core' && !visible.has(group.key)).map((group) => group.key)
    if (hidden.length) {
      lines.push('', 'Not available in this layer: ' + hidden.map((key) => 'api.' + key).join(', ') + ' (outside this layer\'s capability surface; cannot be called — do not infer from the registry)')
    }
  }
  lines.push(
    '',
    'Usage:',
    '    await api.<group>.__help()        // apis in this group, signatures, and one-line usage',
    '    await api.<group>.<api>.__help()  // params, returns, full usage, and examples for this api',
    '    await api.__help()                // this overview',
    '',
    'Discipline: never guess api names or params from memory; call __help first. Use the matching group for app data; files.* is only for the goal files area / static assets / external files.',
  )
  return lines.join('\n')
}

/** Body of `api.<group>.__help()` */
export function renderGroupHelp(key: string): string {
  const group = API_GROUPS.find((x) => x.key === key)
  if (!group) return 'No api.' + key + ' group. Call await api.__help() first to see available groups.'
  const items = group.apis
  if (!items.length) return 'api.' + key + ' has no available apis in this version.'
  const title = key === 'core' ? 'Top-level functions (api.<name>)' : 'api.' + key + ' — ' + group.label
  const lines = [title, '', group.usage, '', 'Available apis:']
  for (const api of items) {
    lines.push('- ' + apiDisplaySignature(api) + ' — ' + api.summary)
  }
  if (group.example) {
    lines.push('', 'Group example:', group.example)
  }
  lines.push(
    '',
    key === 'core'
      ? 'Single api help: await api.<name>.__help()'
      : 'Single api help: await api.' + key + '.<api>.__help()',
  )
  return lines.join('\n')
}

/** Body of `api.<group>.<api>.__help()` */
export function renderApiHelp(full: string): string {
  const api = apiDocOf(full)
  if (!api) {
    const group = full.includes('.') ? full.slice(0, full.indexOf('.')) : ''
    return (
      'No registered api.' +
      full +
      '. ' +
      (group ? 'Call await api.' + group + '.__help() first to see apis in this group.' : 'Call await api.__help() first to see available groups.')
    )
  }
  const lines = [api.full, 'Signature: ' + apiDisplaySignature(api), '', 'Purpose: ' + api.summary, '', 'Usage: ' + api.usage]
  if (api.params) lines.push('', 'Params: ' + api.params)
  if (api.returns) lines.push('', 'Returns: ' + api.returns)
  lines.push('', 'Example:', api.example)
  for (const ex of api.examples ?? []) lines.push('', ex)
  return lines.join('\n')
}

/**
 * Pre-rendered help text: injected at Worker startup so `__help()` returns synchronously,
 * with no host round-trip.
 */
export interface SandboxHelp {
  root: string
  groups: Record<string, string>
  apis: Record<string, string>
}

export function buildSandboxHelp(): SandboxHelp {
  const groups: Record<string, string> = {}
  const apis: Record<string, string> = {}
  for (const group of exposedGroups()) {
    groups[group.key] = renderGroupHelp(group.key)
    for (const api of group.apis) {
      apis[api.full] = renderApiHelp(api.full)
    }
  }
  return { root: renderRootHelp(), groups, apis }
}

/**
 * API-group index in the system prompt: group names and one-line note only, no signatures.
 * When allow is set, list only the allowed groups (prompt-side reconciliation of agent team
 * division, see AGENT_API_PLANES in agent/agentProfile); absent = full (legacy sub-agent brief basis).
 */
export function groupIndexForSystemPrompt(allow?: ReadonlySet<string>): string {
  return API_GROUPS
    .filter((group) => !allow || allow.has(group.key))
    .map((group) =>
      group.key === 'core'
        ? '- Top-level functions: ' + group.intro
        : '- api.' + group.key + ' — ' + group.label + ': ' + group.intro,
    )
    .join('\n')
}

/** Concise list for the settings page / sub-agent brief: group → entries */

/** Two-line compact header (shared by common prefix and dedicated areas after agent team division) */
export function renderCompactApiHeader(): string {
  return (
    '### Sandbox API quick reference (signatures + one-line purpose)\n' +
    'Scan this before writing code; for full params, returns, examples, and boundaries call api.<group>.<api>.__help() on demand — do not guess.'
  )
}

/**
 * Compact group-block body (one `#### api.<group> — name` section per allowed group).
 * When allow is set, render only allowed groups (prompt-side reconciliation of agent team division);
 * absent = full. core group members reconcile by bare function name at runtime (api.fetch, not
 * api.core.fetch), so pruning also goes by name: render only allowed top-level functions (help is
 * always present — looking up help must not be blocked); if none, the whole group is omitted.
 */
export function renderCompactApiGroupBlocks(allow?: ReadonlySet<string>): string {
  const lines: string[] = []
  for (const group of API_GROUPS) {
    if (allow && group.key === 'core') {
      const apis = group.apis.filter((api) => api.name === 'help' || allow.has(api.name))
      if (apis.length <= 1) continue
      lines.push('#### Top-level functions (api.<name>) — ' + group.label)
      if (group.usage.trim()) lines.push(group.usage.trim())
      for (const api of apis) {
        lines.push('- `' + api.signature + '` — ' + api.summary + (api.trap ? '. ' + api.trap : ''))
      }
      lines.push('')
      continue
    }
    if (allow && !allow.has(group.key)) continue
    lines.push('#### ' + (group.key === 'core' ? 'Top-level functions (api.<name>)' : 'api.' + group.key) + ' — ' + group.label)
    if (group.usage.trim()) lines.push(group.usage.trim())
    for (const api of group.apis) {
      lines.push('- `' + api.signature + '` — ' + api.summary + (api.trap ? '. ' + api.trap : ''))
    }
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}

/**
 * Compact 'signature + one-line purpose' handbook for the system prompt (statically injected in the first round).
 *
 * Difference from the full handbook it replaces: no code-example fences, no params/returns
 * sections, no group example — full parameters, return shapes, runnable examples and boundaries are
 * fetched on demand via api.<group>.<api>.__help() (buildSandboxHelp pre-renders into the Worker,
 * query is free). Content still derives entirely from the registry: signature and one-line purpose
 * are the ApiDoc itself, so changing an API updates here automatically (reconciliation discipline
 * in the file header). When allow is set, render only allowed groups (index and top-level functions
 * pruned together); absent = full.
 */
export function renderCompactApiDocumentation(allow?: ReadonlySet<string>): string {
  return (
    renderCompactApiHeader() +
    '\n\nAPI set overview index\n' +
    groupIndexForSystemPrompt(allow) +
    '\n\n' +
    renderCompactApiGroupBlocks(allow)
  )
}

export function catalogGroups(): Array<{
  key: string
  label: string
  intro: string
  items: Array<{ name: string; signature: string; summary: string }>
}> {
  return exposedGroups().map((group) => ({
    key: group.key,
    label: group.label,
    intro: group.intro,
    items: group.apis.map((api) => ({
      name: api.full,
      signature: api.signature,
      summary: api.summary,
    })),
  }))
}

