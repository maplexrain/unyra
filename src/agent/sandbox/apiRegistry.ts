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
import { INTERACTIVE_VISUAL_GUIDE } from '../../learn/ai/interactiveCardGuide'
import type { ApiDoc, ApiGroupDoc, ExecuteApiCatalog } from './core/contract'

export type { ApiDoc, ApiGroupDoc } from './core/contract'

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
        'Registered locations: user directory, data root, each goal directory, current goal, current agent, agent skills directory, current goal files area, and the read-only built-in virtual directory `@unyra` (global skills at `@unyra/skills/<skill>/`, agent skills at `@unyra/agents/<agent-id>/skills/<skill>/`). ' +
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
      a('wait', 'wait(ms | { seconds })', 'Wait some time before continuing', 'For waiting on async results, page loads, or user actions; max 120 seconds. Do not use it to burn time on pure computation or as a blind sleep loop: a new inbound message ends the wait early, and the receipt then carries interrupted:true plus a short message preview — read that message before deciding the next step. Check files / message ids instead of sleeping when you are waiting for a known event.', 'await api.wait(800)'),
      a(
        'ask',
        'ask({ title?, questions })',
        'Show a structured form and block until the user answers; each question is { prompt (question text, NOT text/key/label), type: single|multiple|short|slider|dual_slider|upload, options?: string[] (2–8, required for single/multiple) }; choose the type from the answer shape — choices single/multiple, open text short, one number slider, a range dual_slider, user files upload — not by habit; slider/upload need only prompt; ask only when the answer changes the artifact, otherwise state the assumption and continue',
        'Question item fields: prompt (required question text), type one of single / multiple / short / slider / dual_slider / upload (there is no "text"; free text = short), options 2–8 items for single/multiple, when for linkage, userInfo writes answers directly into the profile. Type selection: choices → single/multiple; open answer → short; one number, duration or count → slider (optional min/max/step/unit/defaultValue, defaults 0–100 / step 1); a range → dual_slider (defaultValue [low, high]); user-provided material → upload (accept / multipleFiles / maxSizeMb, default 32MB). A slider or upload question needs only prompt + type, so do not collapse everything into single/short. Every receipt includes askId, waitedMs and timeoutMs (25s deadline). User cancel returns cancelled:true; timeout returns timedOut:true plus recommendedAction (no pending/background answer — the form is closed and the answer will not arrive later). If the missing profile info does not change the artifact, state the assumption and continue instead of asking. Works also for work: the form appears in the owning role\'s channel ask bubble, with countdown, without going through the role\'s mind.',
        `const r = await api.ask({
  title: 'Confirm scope',
  questions: [
    { id: 'mode', type: 'single', prompt: 'Which way do you want to learn?', options: ['Concept first', 'Practice first'] },
    { id: 'minutes', type: 'slider', prompt: 'Minutes per day?', min: 0, max: 180, step: 15, unit: 'min', defaultValue: 60 },
    { id: 'topics', type: 'multiple', prompt: 'Which topics should I cover?', options: ['Limits', 'Derivatives', 'Integrals'] },
    { id: 'materials', type: 'upload', prompt: 'Upload your course materials', accept: '.pdf,.pptx', multipleFiles: true },
  ],
})`,
      { trap: 'Question item field must be prompt (not text/key/label/title); type is one of single / multiple / short / slider / dual_slider / upload — "text" is invalid (free text = short); single / multiple options are 2–8 items, strings or { label, value }. Do not default every question to single/short: a number/duration/count is slider, a range is dual_slider, files are upload, and these need no extra field beyond prompt + type. User cancel returns { cancelled: true }, timeout returns { timedOut: true, recommendedAction, waitedMs, timeoutMs, askId } — check both before reading answers, follow recommendedAction on timeout, and do not resend the same form; ask only when the answer changes the artifact (direction / scope / difficulty); for non-blocking profile gaps (major / background / habits), state the assumption in the deliverable and use a self-check instead of blocking on a form' },
      ),
      a('tiktok', 'tiktok()', 'Play a system chime', 'Use when the user\'s attention needs to be called back; do not chime repeatedly.', 'await api.tiktok()'),
      a('compact', 'compact({ summary, tasks? })', 'Submit a context handoff summary', 'Call only in a compaction round; summary is the handoff summary, tasks are unfinished items. Old messages become inactive after this round ends.', `await api.compact({ summary: '## Covered\\n- Definition of limit', tasks: ['Continue with the squeeze theorem'] })`, { trap: 'Call only in a compaction round; old messages become inactive after this round ends; do not call repeatedly or repeat the summary to the user' }),
      a('fetch', 'fetch(url | { url } | urls[], { maxChars? })', 'Fetch a web page as Markdown (alias of web.fetch); array = concurrent batch', 'Exactly equivalent to api.web.fetch; this is the name taught in prompts. Returns { ok, title, content, error? }; failures do not throw — check ok first; batch via array (up to 5 pages at once, returns { ok, results: [...] }, one failure marks only itself); maxChars truncates directly, saving your own slice. Default hard timeout 5s per page (pass timeoutMs: 1500–15000 in the url object to override); on timeout switch source or use search snippets. A PDF/document/archive URL is refused immediately with kind — the service converts HTML only, so do not retry it.', `const pages = await api.fetch([url1, url2], { maxChars: 6000 })`, { trap: 'Array = concurrent batch (max 5 pages); 5s default timeout — on failure switch source, never retry the same URL. kind:"pdf"/"document" means the bytes are not a web page: use the snippet or an HTML version' }),
      a(
        'see',
        'see(url | "@files/<file>" | local path | base64 | { url?, base64?, mime?, name? } | { pdf?, page?, name? })',
        'View an image or a specified page of a PDF (attached to your next step)',
        'Use when you need to actually see something: image links found on web pages or APIs, a local image in the goal files area (`@files/...`), local image relative paths, base64 images in code/files, data URLs in @files files, ' +
          'charts and layout in paper/handout/scanned PDFs. Images go through the image channel (same mechanism as the image-viewing api); the receipt itself has no image content — do not put base64 in the return value. Images accept five forms: http(s) image URL, @files image path, local relative image path, data:image/...;base64,..., raw base64 (detected by mime param or magic bytes). ' +
          'For PDFs use { pdf, page }: pdf accepts http(s) URL, @files path, or user-relative file path; page is 1-based, single or array (up to 4 pages at once), omitted = page 1 — renders pages as images only, no text layer; ' +
          'some CJK PDFs with non-embedded fonts may miss glyphs. Image limit 12MB, PDF limit 32MB; compress large images to long edge 1568 before storing; identical images reuse the existing file. For multi-page content call page by page, starting with the pages you need most.',
        `const r = await api.see('https://example.com/chart.png')
if (r.ok) { /* image is in your next step; just describe it */ }
const s = await api.see('@files/chart.png')
const p = await api.see({ pdf: '@files/paper.pdf', page: [1, 3] })`,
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
    'relay',
    'Data relay station',
    'Goal-level shared hand-off objects: name / description / tags / data + auto-maintained logs (no expiry).',
    `relay is one shared table for the whole goal: the role, every work and every agent read and write the same entries by name,
so a work can hand material to a sibling work or to the role, and the role can leave material for the next work.
An entry is { name, description, tags, data, logs }. description and tags are written by you, for you and for other agents:
they are what list() shows, so the right entry can be picked without pulling data into context. logs are maintained by the host
(time / operation / actor for description, tags and data reads and writes; each write also stores a snapshot) and cannot be edited.
There is no expiry: an entry stays until it is overwritten by put or deleted by remove.
Keep data under the limit (about 200,000 chars after JSON serialization): big payloads go to @files via api.files.write, and the relay keeps only the path plus a summary.
Reads are logged too, but repeated reads of the same fields by the same caller within two minutes merge into one log line.
Workflow starts also land here: when the user clicks a workflow, the host writes one entry named wf.<workflow>.<stamp><nonce> (tags include workflow) with { workflow, label, skill, params, nodeId, hint }, and the chat message only quotes that name — always read it with relay.get before acting, never guess the parameters.`,
    [
      a('put', 'relay.put({ name, description?, tags?, data })', 'Create or overwrite one entry', 'name is the identifier (≤64 chars, no line breaks). data is required and must be JSON-serializable. description (≤2000 chars) and tags (≤8, each ≤32 chars) are optional: when omitted on an existing entry they are kept, on a new entry they stay empty. put replaces data wholesale; use update for a partial patch. Receipt: { ok, name, created, revision, chars, limit }.', `await api.relay.put({ name: 'search.limits', description: 'Raw search results for the limits chapter', tags: ['research', 'limits'], data: results })`),
      a('get', 'relay.get(name | { name, field? })', 'Read one entry (async, must await)', 'Without field returns name / description / tags / data / revision / updatedAt. Pass field: "data" | "description" | "tags" to read only that piece (the receipt carries the field under its own name, e.g. { data }); "meta" for description + tags + timestamps without data, "logs" for the audit trail. Miss returns { found:false, names } with a short roster instead of throwing — check found before using data.', `const { found, data } = await api.relay.get({ name: 'search.limits', field: 'data' })`, { trap: 'Always await: an unawaited call is a Promise, not { data }. Read metadata with field:"meta" instead of pulling a 200k data blob into context.' }),
      a('update', 'relay.update({ name, description?, tags?, data? })', 'Patch description / tags / data', 'Writes only the fields passed and actually different; no-op patches return changed:[] and do not bump revision. Missing name fails with RELAY_NOT_FOUND — use put to create. Each real write appends a log line with a snapshot.', `await api.relay.update({ name: 'search.limits', description: 'Raw results (limits chapter, 12 pages)' })`),
      a('list', 'relay.list({ tag?, q?, limit? }?)', 'List entries (metadata only)', 'Returns items: [{ name, description, tags, chars, revision, updatedAt, logCount }] sorted by last update; data never comes back here. Filter with tag (exact) or q (substring over name / description / tags). limit defaults to 100 and is capped there.', `const { items } = await api.relay.list({ q: 'limits' })`, { trap: 'chars tells you whether reading data is affordable; do not fetch every entry\'s data just to see what exists.' }),
      a('logs', 'relay.logs({ name, limit? })', 'Read the audit trail of one entry', 'Newest last, capped by the host (30 per entry). Each line: { at, op: create|read|update, actor: { kind, id, name? }, fields, snapshot?, count? }. snapshot carries the values written by that operation (truncated for very large payloads).', `const { items } = await api.relay.logs({ name: 'search.limits', limit: 10 })`),
      a('has', 'relay.has(name)', 'Cheap existence check', 'Returns { name, found, revision? }; it does not read or log the entry, so it is the cheapest way to test whether a hand-off already happened.', `const { found } = await api.relay.has('search.limits')`),
      a('remove', 'relay.remove(name)', 'Delete one entry', 'Deletes the entry and its logs; returns { removed }. Irreversible — confirm the entry is not needed by another work before removing it.', `await api.relay.remove('search.limits')`),
    ],
    `// A work hands a long dump to whoever runs next
await api.relay.put({ name: 'outline.research', description: 'Sources gathered for the learning path', tags: ['research'], data: pages })
const { items } = await api.relay.list({ tag: 'research' })
const { data } = await api.relay.get({ name: items[0].name, field: 'data' })`,
  ),
  g(
    'exam',
    'Exam (paper creation / attempt side)',
    'Create papers, read papers, grade, write wrong-answer explanations, delete papers.',
    `A paper is a .exam.xml in files + a file node with the exam viewer; open-book papers use .open.exam.xml and kind:"openbook". Create directly with api.exam.create({ title, kind, level, minutes, questions }), which writes an XML under the goal files and attaches the node to the current knowledge point; do not use api.node.create({ kind: "exam" }).
exam.* also manages the attempt side: after submission exam.read() reads the attempt, exam.grade(...) grades it, exam.explain(...) writes explanations.
Reading is always allowed; grading and explanation are stage-constrained (cannot delete while a paper awaits closing). User answer facts (answers/inputs/dwell/blurs) must never be rewritten.`,
    [
      a('create', 'exam.create({ title, kind, level, minutes, questions })', 'Create a new exam paper file', 'kind: quiz|test|exam|openbook. Each question: { type, stem, tags?, options?, answer?, rubric?, points? }; tags is 1–4 short topic labels; single/multiple answer lists the correct option text verbatim (letters are accepted but stored as option content); writes .exam.xml (or .open.exam.xml for openbook) under goals/{goalId}/files and reuses an empty paper shell on the canvas. Open-book papers accept only fill questions, a single ____ blank per stem, and verbatim material-snippet answers.', `await api.exam.create({ title: 'Limits quiz', kind: 'quiz', level: 'medium', minutes: 0, questions: [{ type: 'single', stem: '...', tags: ['limits'], options: [{ id: 'A', text: '0' }, { id: 'B', text: '1' }], answer: ['1'], points: 1 }] })`),
      a('read', 'exam.read(attemptId? | { attemptId?, offset?, limit? })', 'Read paper and attempt (paginated by default)', 'Without attemptId reads the latest; default max 30 questions per call, if questionPage.nextOffset is returned continue with the next page. Grading must read every question before submitting results; small papers return all at once. Each question carries tags, options, referenceAnswer (option contents for choice) and userAnswer values as option contents.', `const paper = await api.exam.read({ limit: 30 })`, { trap: 'A 50-question paper will not return all at once; when questionPage.nextOffset is non-null, continue with the same attemptId and offset — do not grade yet' }),
      a('bank', 'exam.bank({ tag?, type?, search?, offset?, limit? })', 'Read the goal question bank (flat question list)', 'Read-only; call before authoring a paper to reference existing questions and avoid duplicates. Each item has exactly { id, tags, title, type, options, answer }: options lists option contents for choice questions and answer is the reference answer (option contents, never letters). Every question from api.exam.create / a synced .exam.xml is added to this bank automatically when its normalized title + type is new, or refreshed with its options/tags; unknown questions do not need a separate write API.', `const existing = await api.exam.bank({ limit: 100 })`),
      a('grade', 'exam.grade({ attemptId?, passed?, summary?, results })', 'Grade and record', 'Each result: { questionId, correct, score, maxScore, comment, by }; passed decides whether the node is marked mastered. Change only the evaluation layer, never user answer facts.', `await api.exam.grade({ passed: true, summary: 'Basics all correct; inequality direction still needs practice.', results: [{ questionId: 'q1', correct: true, score: 1, maxScore: 1, comment: 'Correct', by: 'agent' }] })`, { trap: 'Write only the evaluation layer (status / results / passed / summary / explanation); user answer facts (answers / inputs / dwell / blurs) must never be rewritten' }),
      a('rotateSheet', 'exam.rotateSheet({ sheetIndex?, degrees?, attemptId? })', 'Rotate the whole handwritten answer sheet clockwise', 'If the photo is sideways or upside down, straighten the whole sheet before cropping (degrees default 90, options 90/180/270). After rotating, the upright image is automatically attached back to the model for confirmation in the next hop.', `await api.exam.rotateSheet({ sheetIndex: 0, degrees: 90 })`),
      a('previewCrop', 'exam.previewCrop({ questionId, box, sourceImage?, attemptId? })', 'Preview crop with a red box', 'Draws a prominent red box of the intended crop on the original image and attaches it back for visual inspection by the model. The model checks for truncated stems, missing formulas, or too-large/small ranges; adjust box and preview again if imperfect, then call cropAnswer to actually crop.', `await api.exam.previewCrop({ questionId: 'q1', box: [120, 50, 480, 950] })`),
      a('cropAnswer', 'exam.cropAnswer({ questionId, box, sourceImage?, attemptId? })', 'Crop handwritten answer and attach to the question', 'Crops a question\'s handwritten region from a phone photo and attaches it to that question for review. box is [ymin, xmin, ymax, xmax] (0–1000, e.g. [120, 50, 480, 950]) or { x, y, width, height }.', `await api.exam.cropAnswer({ questionId: 'q1', box: [100, 50, 450, 950] })`, { trap: 'box is [ymin, xmin, ymax, xmax] (0–1000); use previewCrop red-box preview before actual cropping' }),
      a('explain', 'exam.explain({ content, attemptId? })', 'Write wrong-answer explanations', 'Second step after grading, stored on the same attempt record; content is Markdown explanation, and the record file opens automatically after writing.', `await api.exam.explain({ content: '## Wrong-answer analysis\\n\\nQuestion 2 went wrong at...' })`),
      a('delete', 'exam.delete({ id? })', 'Delete an unattempted paper', 'Attempted papers are learning records the agent cannot delete; only clean empty drafts.', `await api.exam.delete({ id: 'ex_xxx' })`),
    ],
  ),
  g(
    'userInfo',
    'Learner profile',
    'Nickname, age, education, major background, current role, skills, etc.',
    `The profile does not enter the system prompt; call get once when tailoring to this person. update is incremental —
write only fields passed in. get never returns the avatar; write the avatar with setAvatar from a local image file, and the profile keeps only an asset: URL.`,
    [
      a('get', 'userInfo.get()', 'Read learner profile', 'Returns the model-facing profile (without avatar); error when no current user. Fetch once before personalizing explanations.', `const me = await api.userInfo.get()`),
      a('update', 'userInfo.update({ field: value })', 'Incrementally update profile', 'Unrecognized fields are explained one by one; do not pass a pile of uncertain values at once.', `await api.userInfo.update({ major: 'Computer Science', level: 'Undergraduate' })`),
      a(
        'setAvatar',
        'userInfo.setAvatar(path)',
        'Set the learner avatar from an image file',
        'Accepts a local absolute path or an @-alias (@files/…, @goal/…). The image is copied under the current user\'s assets/ as avatar-<timestamp>.<ext>; only PNG, JPEG, WebP, GIF and BMP are accepted, up to the avatar byte limit. The returned reference is an asset: URL — never a file path or base64; the old avatar file is pruned automatically.',
        `await api.userInfo.setAvatar('@files/photo.png')`,
        { trap: 'get never returns the avatar; do not pass the returned asset: URL back as a file path.' },
      ),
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
    'task',
    'Task list',
    'Work-only: create / view / add, edit, delete todos, submit task when done.',
    `task belongs to the current work session; an unsubmitted task blocks new task.create and skill dispatch,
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
    'Fetch web pages as Markdown, search the web and summarize, and download usable pictures into the goal files area (verification needed for creative deliverables and web-related coding; not for pure local debugging).',
    `Decide first whether to search: creative work such as creating goals / planning structure / writing handouts / creating exams needs verification from authoritative sources;
deterministic work such as pure algorithms, local logic, debugging your own code, format conversion, computation and organizing do not search.
Exception: code that calls third-party APIs or depends on protocols / specs / SDK behavior must search — read official docs first, never guess API behavior. Stop when one search is enough.
Verification means really reading sources: after search pick 1–3 most authoritative results and fetch full text; writing from snippets alone is just going through motions.
Handouts and explanations that would benefit from a figure: call web.images and embed the returned @files refs — pictures are downloaded locally, remote URLs are never allowed in a document.
Fetch failures do not throw ({ ok:false, error }); search defaults to 5 results, default contentMode:"snippet" (summary-level, no full text).
Never dump raw results of multiple queries into context in full — filter fields first.`,
    [
      a('fetch', 'web.fetch(url | { url })', 'Fetch a web page as Markdown', 'Same as api.fetch; 5-second default hard timeout (pass timeoutMs: 1500–15000 in the url object to override) — on timeout or failure switch sources or use search snippets, never retry the same URL. Use it to read authoritative originals for creative research and web coding (snippets are not evidence).', `const page = await api.web.fetch('https://example.com/spec')`, { trap: '5-second default timeout: on failure switch source, never retry the same URL' }),
      a('search', 'web.search({ query, count?, contentMode? } | query, opts?)', 'Web search (hits tagged html / pdf / document)', 'Returns { ok, results: [{ title, url, kind: "html" | "pdf" | "document", snippet, summary, rerank_score, authority?, content? }] }. Default contentMode:"snippet" (summary only, no body); use web.fetch to read originals; pass contentMode:"full" only when truly needed in the search receipt. Only html converts to Markdown: a pdf/document hit looks like prose in the snippet but api.fetch rejects it instantly, so take the snippet or an HTML version. Add domain qualifiers to broad terms. Call for creative deliverables (goal / structure / handout / exam) and web coding (API / protocol / spec / SDK); do not call for pure algorithms, local debugging, computation, or format conversion.', `const r = await api.web.search({ query: 'squeeze theorem textbook explanation', count: 5 })`, { trap: 'Default returns snippets only; read 1–3 most authoritative full texts with web.fetch — do not cram search bodies into context. Do not fetch kind:"pdf"/"document" hits: they are refused in milliseconds, use their snippet or an HTML edition' }),
      a('images', 'web.images({ query | url | image, maxImages?, minWidth?, minHeight?, attach? } | query)', 'Find pictures for a document and download them into the goal files area', 'Searches the web (or harvests the page you pass), picks real illustrations, downloads the bytes and stores them as ordinary local files — returns { ok, found: [{ ref: "@files/<fileName>", name, caption, width?, height?, source, page? }], pages, skippedDocuments?, note }. There is no text→image search endpoint in the Search API: this is search + page harvest + local download, so the picture survives offline. Reference in a document as ![caption](@files/<fileName>) — never hot-link the remote https URL. Defaults: maxImages 3 (≤12 candidates; downloading 12 does not mean embedding 12 — a document keeps 1–3), minWidth 320 / minHeight 200 (icons, thumbnails, og/logo site assets rejected), attach 2 (that many are shown to you on the next step so you can judge them), pages 3. Search hits that are PDFs or office documents are skipped before download, and a failure receipt carries nextAction. Pass { url } to harvest a specific page (no search key), { url, query } to pick that page\'s picture about one concept, or { image } to keep one known picture.', `const pics = await api.web.images({ query: 'Fourier transform time and frequency domain diagram', maxImages: 2 })`, { trap: 'Do not paste the returned `source` URL into the document — only `ref` (@files/…) is a durable local file; drop pictures that do not actually explain the section. Blind keyword search mostly hits PDFs: when you already cite an authoritative textbook section page, harvest that page directly with { url } (optionally + query) instead of retrying keywords' }),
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
      a('tabs', 'browser.tabs()', 'List this agent\'s browser tabs', 'First step of any task; address tabs by tabId afterward. Lists only tabs in this agent\'s scope — not user web pages or other agents\' tabs. Each tab also reports `control`: "user" means the person took the page by hand, every read/write on it is refused until they hand it back.', 'const tabs = await api.browser.tabs()', { trap: 'Operate only your own scope; web tabs the user is viewing are not yours' }),
      a('activate', 'browser.activate(tabId)', 'Make this the agent\'s active tab', 'If the target URL is already open, activate it instead of open; changes only the default target of browser.*, not the document-area current tab.', 'await api.browser.activate(tabId)'),
      a('close', 'browser.close(tabId | tabId[])', 'Close this agent\'s browser tabs', 'Close intermediate search / trial tabs when done; never touch user web tabs.', 'await api.browser.close(tabId)'),
  a('handoff', 'browser.handoff({ tabId?, title, description })', 'Hand the live page to the user for a step only they can do', 'For logins, captchas, SMS codes, payments, or any step that needs a person. Returns immediately: the request appears under the page and your run parks (stops before its next step) until the user presses Continue or sends you a message. Do not wait inside this call and do not poll or retry; when you are woken, re-read the page (index/text) before acting — they may have changed it.', "await api.browser.handoff({ title: 'Sign in', description: 'Log in with your account, then press Continue' })", { trap: 'Never ask for a password in chat: hand over the page instead' }),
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
      a('screenshot', 'browser.screenshot(tabId?, opts?)', 'Screenshot the web view', 'Captures the current page into the goal files area and returns an @files URL; with target, produces a DOM element long screenshot.', "const pic = await api.browser.screenshot()"),
      a('toImage', 'browser.toImage(tabId?, target, opts?)', 'Render a DOM element to image / long image', 'Converts the element to an image in the goal files area; automatically isolates floating masks, sticky headers, and popups (isolate: true); stitched long image for very long articles (full: true). Also callable as elementImage.', "const pic = await api.browser.toImage('article', { isolate: true, full: true })"),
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
      a('screenshot', 'ui.screenshot()', 'Screenshot the document area', 'Captures into the goal files area for the next step; only when you must visually see it.', `await api.ui.screenshot()`),
      a('superdoc', 'ui.superdoc(superdoc file node uuid) or ui.superdoc(host doc uuid, name)', 'Open a super document tab', 'A super document is a .html file node in files with viewer=superdoc. After writing, use the single-arg form with the file node\'s own uuid (the one from the node.create receipt) so the user sees it.', `await api.ui.superdoc('b77079f4-…')`),
      a('dom', 'ui.dom(async (root) => { ... })', 'Controlled DOM read/write', 'root provides exists/count/query/text/attr/html/rect/click, etc.; document area only.', `await api.ui.dom(async (root) => { return await root.text('h1') })`, { trap: 'Scope is only the document area — web pages inside browser tabs are not included' }),
    ],
  ),

  /* ---------- Generic files and runtime ---------- */
  g(
    'files',
    'Generic files (restricted)',
    'Only for the goal files area and external files; cannot read/write app data.',
    `files.* is a generic filesystem, not the entry point for app data. Allowed scopes:
- '@files/**' (the current goal\'s single file area; all local artifacts, images, attachments and deliverables);
- directories outside the data root that the user has granted.
Teaching documents, meta, exam papers, superdocs, chat.json, state.json, user.yaml,
workflow.json, method.json, reading.json and other app data always go through the matching api group;
files.* rejects them with a hint to the right group.`,
    [
      a('read', 'files.read(path, { encoding?, offset?, maxBytes? }?)', 'Read a real file', 'Reads external files and the read-only built-in virtual directory `@unyra` (build-time app data / built-in skills). Text supports offset/maxBytes (char-based slice), binary returns base64. Nested string fields over 32000 chars are folded in receipts (first 300 / last 100 chars shown) with totalChars/shownRanges/nextOffset; continue with offset=nextOffset in 32000-char chunks.', `const src = await api.files.read('@files/main.py')`, { trap: 'Long file content comes back folded: read the next chunk with api.files.read(path, { offset: nextOffset }); do not guess the threshold.' }),
      a('write', 'files.write(path, content, { encoding?, overwrite? }?)', 'Write a real file', 'Creates parent directories automatically; non-app data only. Deliverables default to the goal files area (`@files/...`). `@unyra/**` is a read-only built-in virtual directory and rejects writes. Writing .exam.xml / .lesson.xml / superdoc HTML may auto-rename from the content title: the top-level url in the receipt is the authoritative path afterward (sync.renamed says whether it renamed); use it for validation and delivery, not the original path.', `const w = await api.files.write('@files/notes.txt', 'hello')`),
      a('edit', 'files.edit(path, { replace?: { target, replacement, all? }, edits?, content?, start?, end? }?)', 'Edit a real file', 'String replacement uses replace: { target, replacement, all? } (target is old string, replacement is new string — not replace+content); multiple edits use edits: [{ target, replacement }]; range replacement uses start/end (1-based line numbers) + content; non-app data only; `@unyra/**` is read-only.', `await api.files.edit('@files/main.py', { replace: { target: 'print(1)', replacement: 'print(2)' } })`),
      a('list', 'files.list(path?)', 'List a directory', 'Lists external directories and the read-only built-in virtual directory `@unyra` (e.g. `@unyra/skills`). A directory that does not exist yet (e.g. fresh goal @files) returns ok:true with entries:[] and exists:false instead of failing.', `const items = await api.files.list('@files')`),
      a('stat', 'files.stat(path)', 'Stat a file or directory', 'Returns size, type, and timestamps; works for external files and `@unyra/**`.', `const st = await api.files.stat('@files/main.py')`),
      a('mkdir', 'files.mkdir(path)', 'Create a directory', 'Parents auto-created recursively; non-app data directories only (@files, external directories); `@unyra/**` is read-only.', `await api.files.mkdir('@files/output')`),
      a('copy', 'files.copy(from, to, { overwrite? }?)', 'Copy a file or directory', 'Both ends must be non-app data, or `from` may be a file inside `@unyra/**` to copy built-in content out to a writable path; `to` cannot be `@unyra/**`. overwrite decides whether to replace an existing target.', `await api.files.copy('@unyra/skills/process-feedback/references/feedback-template.md', '@files/feedback-template.md')`),
      a('move', 'files.move(from, to)', 'Move / rename', 'Both ends must be non-app data; `@unyra/**` paths are read-only and cannot be moved; rename app data through the node channel (api.node.update).', `await api.files.move('@files/a.txt', '@files/b.txt')`),
      a('delete', 'files.delete(path)', 'Delete file/directory', 'Non-app data only; `@unyra/**` is read-only; irreversible — confirm first.', `await api.files.delete('@files/tmp.txt')`),
      a('download', 'files.download(url, path?)', 'Download a file', 'Downloads remote images, PDFs, or binary data straight to the specified file (12 s timeout). Failure receipts carry code: DOWNLOAD_HTTP / DOWNLOAD_TIMEOUT / DOWNLOAD_FAILED plus status or timeoutMs when known — read the code before deciding to change source; do not retry the same guessed URL.', `await api.files.download('https://example.com/figure.png', '@files/figure.png')`),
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
list entries include compact slots/attrs signatures; to inspect full examples for selected tags, call api.design.component.get(['TagA', 'TagB']) in one batch (or a single id/tag);
to create a new layout recipe call register / update / delete.`,
    [
      a('component.list', 'design.component.list({ query?, source? }?)', 'List registered layout recipe components', 'Exposes id, tag, name, short description, and compact slot/attr signatures (slots: name or name! when required; attrs: name:type=default) to save tokens; supports query filtering and source (builtin/external). Use component.get([tags]) for full examples of selected components. Also works as design.componet.list.', "const res = await api.design.component.list()"),
      a('component.get', 'design.component.get(idOrTagOrArray)', 'Get detailed component signature and slots; single target returns { ok, component }, array returns { ok, components, missing? } — read fields under res.component / res.components, not top-level', 'Returns { ok, component } for one target or { ok, components, missing? } for an array of ids/tags; read fields under res.component (single) or res.components (array), not top-level. Each component carries tag, name, description, slots, attrs, markdown, math, example, and file. example is ready to copy: it is wrapped in a `component` code fence. markdown lists fields parsed as Markdown; math lists fields rendered as LaTeX; undeclared fields are plain text. External component file points to a TSX file under doc-design/. Also works as design.componet.get.', "const res = await api.design.component.get(['Notice', 'Formula']); const list = res.components"),
      a('component.register', 'design.component.register({ tag, name, description, markdown?, math?, source?, example?, slots?, attrs? })', 'Register a new layout recipe component (writes external TSX file)', 'Creates users/{uid}/doc-design/doc-component--{id}.tsx template and hot-reloads; does not write localStorage. markdown / math explicitly declare which slots or attributes take part in Markdown / formula rendering. The default template generates a JSX component in React; pass source for a full custom component (TSX, export default { kind:\'doc-component\', ..., component(props) { return <div>...</div> } }). Also works as design.componet.register.', "const res = await api.design.component.register({ tag: 'Notice', name: 'Notice card', description: 'Highlight an important note', markdown: ['describe'], source: '...' })"),
      a('component.update', 'design.component.update({ id, name?, tag?, description?, markdown?, math?, source?, example?, slots?, attrs? })', 'Update an externally registered layout component', 'Updates the TSX file under doc-design/ and hot-reloads; built-in components cannot be modified. markdown / math adjust which fields take part in Markdown / formula rendering. Custom components must pass source (full TSX source). Also works as design.componet.update.', "const res = await api.design.component.update({ id: 'c-custom-1', markdown: ['describe', 'item'] })"),
      a('component.delete', 'design.component.delete(id)', 'Delete an externally registered layout component', 'Deletes the TSX file under doc-design/ by id; built-in components are protected and cannot be deleted. Also works as design.componet.delete.', "const res = await api.design.component.delete('c-custom-1')"),
    ],
  ),

  g(
    'agent',
    'Agent directory & own strategy',
    'Shared by role: api.agent.list() returns the roster; api.agent.strategies() / setStrategy() read and change this agent\'s own role/work strategy. The built-in creator role also receives api.agent.create() to build a custom external agent from a description.',
    `When you need to know which agents exist and what each handles, call list first; returns all currently registered agents (built-in + free chat + external).
Identity is read-only here for most roles; only the built-in creator role can add a new external agent with api.agent.create(). Rename and delete stay in settings. You may inspect and change only your own strategy, and every change posts an editable setting bubble so the user can adjust it.`,
    [
      a('list', 'agent.list()', 'List registered agents', 'Returns { agents: [{ id, name, bio }], count }; all registered agents (built-in + free chat + external), built-in first, external after.', `const { agents } = await api.agent.list()`),
      a('strategies', 'agent.strategies()', 'Read this agent\'s own role/work strategy classes and current selection', 'Returns { ok, role, work }; each entry is { id, label, description?, selected, options: [{ id, label, short?, description?, selected }] }. Call this before setStrategy: use only the class ids and option ids returned here.', `const { role, work } = await api.agent.strategies()`),
      a('setStrategy', 'agent.setStrategy({ role?: { classId: optionId }, work?: { classId: optionId } }, description?)', 'Change this agent\'s own strategy and post an editable setting bubble in the current chat', 'selection maps a layer to { classId: optionId } pairs; class and option ids must come from agent.strategies(). description is a short user-facing note shown on the bubble. The bubble contains the strategy form so the user can adjust it manually; the change is applied ~500 ms later and the call resolves with { ok, id, applied, current } or { ok:false, error }.', `await api.agent.setStrategy({ role: { persona: "concise" } }, "Switch the tone to more concise")`, { trap: 'Only your own strategy can be changed; unknown class/option ids fail without posting a bubble. The bubble already lets the user re-adjust, so do not also chat.send the same strategy summary.' }),
      a('create', 'agent.create({ name, bio, rolePrompt, avatar?, baseRole? })', 'Create a new external agent from a description (built-in creator role only)', 'Persists a normal external agent directory and adds it to the roster immediately. name is the display name (short, ≤40 chars recommended); bio is a one-sentence duty; rolePrompt is the complete self-contained system instructions stored as an exclusive role-layer prompt; avatar is one built-in catalog id (chat, grad, bot, book, flask, compass, spark, brain, wrench, palette, route; default spark); baseRole is tutor | examiner | designer (default tutor) and selects the underlying execution API surface. Returns { ok:true, agent:{ id, name, bio, avatar, baseRole }, summary } or { ok:false, error }.', `const res = await api.agent.create({ name: "Speaking Coach", bio: "Practices spoken English and corrects pronunciation.", rolePrompt: "You are a strict but encouraging oral English coach. ...", avatar: "spark", baseRole: "tutor" })`, { trap: 'Only the built-in creator role has this method. Call api.agent.list() first and do not duplicate an existing matching agent. Use the receipt values; never invent an id or write agent files yourself.' }),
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
// always use w.id afterward, not w.name`, { trap: 'List first for existing work that can continue; a new one re-reads materials from empty context, do not open new sessions for small tasks; remember the receipt id in api.relay' }),
      a('kill', 'work.kill(id)', 'Delete a work session', 'Aborts the current round, then deletes the session and context together; irreversible.', `await api.work.kill("8f3a…")`, { trap: 'kill deletes, not stops; use stop if you want to keep the context for continuation. Argument is id' }),
      a('send', 'work.send({ id, text?, refMessageIds?, messageId?, history? })', 'Send work a task or follow-up', 'Take id from work.list() or work.create receipt (`workId` too; pass verbatim — not the display name). text is the full task; pass `skill=<id>` in text when dispatching a skill from the injected skill index. refMessageIds/messageId references an inbound message (or envelope id) for verbatim text + attachments. If refMessageIds/messageId is omitted, the latest user/group inbound is auto-attached and the receipt carries `autoRefMessageId`. history is an optional prior-context digest (earlier events, deliveries, ids) rendered in `<prior_context>`. The inbound body carries `[dispatchedAt ISO]` and each referenced message its `sentAt`; receipts carry `at` (and create carries `createdAt`). `mode: started|queued` is output only (never an input): started = idle work began this round; queued = work was already running and this message waits for the next turn boundary. A successful kind:delivery host.send auto-submits the open task (receipt `taskAutoSubmitted:true`). Work\'s live progress is rendered automatically by the chat UI — do not write status into outward `text`.', `await api.work.send({ id: "8f3a…", text: "skill=workflow-teach-node Continue", history: "Earlier round delivered node dc9714c5; learner asked for a feedback pass." })`, { trap: 'WORK_NOT_FOUND means this id is not in the live ledger: call work.list(); if work.create just returned ok:true, retry with the same returned id — never create a replacement or pass a display name. For feedback/retrospective/follow-up dispatches to a new work, include `history` rather than making the work ask back.' }),
    ],
  ),

  g(
    'chat',
    'Channel chat',
    'Role-exclusive: chat.send sends messages to user / Agent / Work / group channels with attachments; in group, @ only copies context, mention is the sole activation switch, cc is the copy list. suggest offers clickable next-step suggestions in the user\'s voice.',
    `All outward messages from a role go through channels: user (user DM), agent (other role DM), group (group chat), work (own work).
Each inbound message is annotated by the host with source and timestamp; chat.send\'s text is the only conversational body, not a thinking process; \`interactive\` is a structured UI payload, not a second body.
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
Put large intermediate results (research originals, logs, JSON) in \`api.relay\` (or @files) and pass only the entry name / path in \`text\`; the only structured UI payload chat.send accepts is \`interactive\` (HTML card), not arbitrary fields.`,
    [
      a('send', 'chat.send({ channel, to?, cc?, mention?, text, title?, tags?, suggest?, messageId?, deliveryFrom?, attachments?, final?, silent?, interactive? })', 'Send a message to the specified channel', 'channel is user / agent / work / group; agent needs to=role id, work needs to=work session id (not display name); in group to is compatible as the single mention; cc is the copy list (string[], multiple allowed, \`text\` must @Name each one — no activation, no new round); to actually activate a role use only the single mention="role id" (only one, and \`text\` must @ the same name). Group three forms: ①user only = \`text\` starts \`@User \`, no to/cc/mention, top-level main post; ②report+copy delegator = \`text\` @User and @Delegator, set cc, no mention, top-level main post, delegator enters context only; ③copy only = \`text\` @Delegator, set cc, no @User, no mention, follows current active thread or top-level if none. silent:true only agent / group, context only, no activation, cannot combine with mention; DM-source first reports via user channel, then agent channel to="delegatorRoleId" + silent:true to copy; final:true marks this as the final outward reply of this round — the host won\'t auto-send the round-end text after a success receipt; do not add to intermediate receipts / progress / discussion, and it only means the round is finished, unrelated to deliveryFrom\'s ledger and not indicating deliverables; title is a short card header, optional, hard limit 10 chars (truncated): when one agent sends multiple messages in a row the UI stacks them as cards, header prefers title, else 01 / 02 index; it is an index only, not a substitute for body. interactive is an optional free-form card for user / group only: { title?, description?, html, js?, height?, width?, access?, wait?, state? }; html is layout with Tailwind atomic classes / inline styles (no <script>, a form or controls; Tailwind classes must appear in html — classes added later by js are not compiled; use app theme tokens for color: bg-paper/bg-card/bg-elevated/bg-sunken, text-ink/text-ink-strong/text-ink-soft/text-ink-faint, border-line/border-line-strong, bg-seal/text-seal; the card injects the current theme vars and updates them live), js is the behaviour function body with { root, api, message, signal } in scope; root (also message.el) is the card\'s own DOM; message.theme is the current theme key; api is read-only node.list/get/search, relay.get/list/has, setting.list/search by default; access:"write" also exposes userInfo.get/setAvatar, web.images, files.download and message.upload(file) / message.uploadUrl(url) (both return {ok,path}) so the card can search/choose an image or apply a user\'s upload directly; local images: `web.images` returns `@files/<fileName>`; use a static `<img src="@files/<fileName>">` or `await message.asset(ref)` (returns a data: URL), and if JS creates the image set `img.src` to that returned string — never to the raw ref, an object, or a custom `data-ref`; never use a bare `@files/...` as a network URL or a `127.0.0.1` URL; call message.submit(data) to return answers to you, message.setState / resize / close for local behavior. Design for one decisive user action, not a chain of questions: apply directly in js when possible; otherwise collect all inputs and submit one complete action payload with wait:true so the runtime resumes you without a second user message; offer upload / search-and-choose / keep-current alternatives in the same card when the material may be missing. Never put file bytes into message.submit (8k result cap); use message.upload / uploadUrl. Keep html small (≤48k chars, html+js ≤64k) and put a full app in a document node instead. wait:true parks the loop at the next hop boundary until the person submits or sends a message; chat.send itself never blocks. Use text as the short lead-in and fallback for search/mobile. tags is an optional string[] of visible labels on the bubble — habitually pass 1–5 concise tags in the user\'s language (each ≤16 chars, leading # stripped, deduped, truncated) naming the message type and topic, e.g. ["reply", "limit"] or ["progress", "research"]; not a sentence and not a substitute for body. suggest is next-step suggestions (user voice): user / group messages only, up to 4, each ≤60 chars; UI hangs below the bubble; clicking fills the input box and sends back on the same channel. Write what the user would say, not your reply or summary; leave empty if unsure. text remains the conversational body (interactive is a structured app payload, not body); deliverable completion notices may use a line `---`: casual one-liner before, detailed changes / index names / identifiers / technical details after; UI shows only the short sentence by default, expandable; do not use for ordinary conversation. attachments may carry images/files: plain strings (@files paths or http(s) image URLs) or \`{ image|file, name? }\` objects; external image links are downloaded and rehosted, max 4. A local video file (@files/clip.mp4 …) goes in as a \`file\` and shows as a still frame with a progress bar in the bubble (it plays muted only while the pointer is over it); clicking it opens a preview window that plays it (mp4 / m4v / mov / webm / mkv only — Chromium plays nothing else; other containers stay ordinary files); http(s) URLs remain image-only. messageId may reference a user message in the current role conversation (envelope id after the channel header id: also works); UI shows a quote bar above the message that jumps back on click; the round\'s delivery ledger is attached automatically to user / group bubbles — do not hand-write deliveryFrom just for display; use \`deliveryFrom\` only to forward the full ledger snapshot (files + sources, not incremental) of a source message: work ledger accumulates per work session, role ledger per current round; if the given id carries no ledger the message still sends with a warning instead of failing, listing available ledger ids — omit \`deliveryFrom\` to fall back to this turn\'s ledger. Long intermediate data (logs / raw results / JSON) goes to api.relay or @files; text carries the entry name, never the payload. Return includes at least ok; on success channel and message id, resolvedMentions (the confirmed @ recipients — treat an @ as valid only when the name is listed here), plus deliveryAccepted { attached, files, sources, fromMissing? } for the ledger actually attached to this bubble (attached:false + warning when deliveryFrom pointed at a ledger-less source); to is the actual delivery role; mention is the actually activated target.\n\n' + INTERACTIVE_VISUAL_GUIDE, `await api.chat.send({ channel: "group", mention: "researcher", title: "Verify sources", tags: ["review", "sources"], text: "@Researcher Three sources verified.\\n---\\n1. Official site text supports...\\n2. The second source conflicts with the official statement...\\n3. Citation locations: ...", suggest: ["Organize these three sources into a table", "Verify the next batch of sources"] })`, { trap: 'Tasks from group chat must not use DM delegation; only tasks started by the user in DM go through the agent channel. @ / cc are copy only and do not start anyone; activation requires the single mention. silent is not "do not send": it enters context only without activation — do not use in ordinary replies. `---` is only for deliverable completion notices; do not hide ordinary conclusions in the detailed part. Add final:true only when the round truly ends; a round may have receipts or progress first, and only the last final reply gets final. suggest only for user/group and must be in user voice; it does not execute for you — clicking sends it back as a user message.' }),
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
      a('send', 'host.send({ text, kind?, internalNotes?, handoff?, delivery?, messageId?, extra? })', 'Return the result (delivery, discuss, or handoff) to the owning role (optionally with ledger)', 'text is the conclusion for the role (only conclusion + artifact locations + unfinished items/gaps; put raw logs / long JSON in extra); delivery is fixed as { files?: [{ path, title?, action?: created|updated|deleted, note?, goalId? }], sources?: [{ title, url }] }, returned with the text; title is display-only (optional; teaching docs resolve node titles automatically), path alone identifies the target; wrong fields are rejected (`DELIVERY_SCHEMA_INVALID`); multiple calls in a work session accumulate and dedupe by path / URL; if you created, updated, or deleted any node (doc / file / exam / classroom / superdoc — a doc node counts as a file artifact) or cite any source, you MUST pass delivery in the final kind:"delivery" host.send; omit it only when the reply has no artifact and no source (an empty ledger is ignored, not a substitute). The receipt echoes deliveryAccepted { attached, files, sources, autoAddedFiles?, deduped?, missingNodeWrites? }; created/updated node artifacts (including source file nodes) omitted from delivery.files are auto-added in the same call when resolvable (check autoAddedFiles; no need to resend host.send), and resending paths already in the ledger re-attaches the existing entries (deduped:true) so the message stays forwardable. Only unresolved/deleted node writes still return missingNodeWrites + warnings. `path` is a real path only — no nodeId field, no data-tree title path, no bare uuid, no type suffixes (`/teaching`, `/exam`), no `@workspace` / `@workspaces`: ① teaching document: `@docs/<nodeId>`; ② goal file: its actual receipt path (`@files/<file>`; superdocs `.sdoc.html`, classrooms `.lesson.xml`, exams `.exam.xml`, record HTML use their real file paths) or `@goal/<file>` under the goal root; ③ external file outside the goal: a full absolute path (e.g. `C:/Users/…/report.pdf`). The content browser decides how to open the target from the path; wrong path / deleted target / missing disk file degrades to non-clickable plain text, so better omit a row than guess. Each sources item needs title and a full http(s) URL (pass [] when there are no external sources, never invent). messageId may reference the task message from the role; extra={title?,text,format?} holds raw data / long logs. kind: "delivery" (default, closes the task) / "discuss" (align before continuing, does not count as delivery) / "handoff" (missing capability; requires handoff: { missingCapability, suggestedRole?, expectedResult? }; the role fills the gap and comes back with new conditions); the receipt uses `delivered:false` + `queued:true` for discuss/handoff — queued means it entered the role context and awaits its turn, not a send failure; internalNotes carries context for the role only (never shown to the user). Recipient is fixed to the role that created this work.', `await api.host.send({ text: "Research complete: conclusions in @files/brief.md.", delivery: { files: [{ path: "@files/brief.md", action: "created" }], sources: [{ title: "Official docs", url: "https://example.com/spec" }] }, extra: { title: "Raw sources", text: rawNotes } })`, { trap: 'delivery only accepts files / sources object arrays, not strings or Markdown; paths must be real paths — teaching docs use @docs/<nodeId>, files use their receipt path (@files/... / absolute); title is display-only and never resolves the target — never send nodeId or use title as a path; pass sources: [] when there are no external sources, never invent URLs; unresolvable paths degrade to plain text. thisCall in the receipt is this call\'s diff; cumulative (and legacy files / sources) is the work-session cumulative value; deliveryAccepted echoes attached/files/sources (plus autoAddedFiles when omitted node writes were auto-included, deduped:true when re-sending existing ledger entries re-attached them, and missingNodeWrites + warnings only for unresolved writes); each message attaches this diff (or the re-attached existing entries when deduped), never re-reporting unrelated historical files as new.' }),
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
      a('search', 'setting.search(pattern)', 'Regex search setting modules (id / title / description / field text)', 'pattern is a regular expression (case-insensitive), matched against module id, title, description, and every field key / label / description / option label / value. Returns { ok, modules } in the same shape as list. Use it when you only know what the setting is about (e.g. "theme|color").', `const { modules } = await api.setting.search("theme|color")`),
      a('set', 'setting.set(id, options, description?)', 'Change a setting module; posts an interactive bubble in the current chat channel', 'id is the stable module id from list / search; options is an object of { optionKey: value } pairs matching the module schema (any subset of its fields); description is a short user-facing note about this change shown on the setting bubble (optional, defaults to the module title). The bubble (with the module form so the user can adjust it) is posted to the current channel — group if the newest inbound message came from group chat, otherwise the user DM — and the change is applied ~500 ms later after the bubble is visible; the call resolves once applied with { ok, id, applied, current } or { ok:false, error }.', `await api.setting.set("appearance.theme", { theme: "dark" }, "Switch the app to the dark theme")`, { trap: 'id and option keys are case-sensitive schema keys; invalid options fail without posting a bubble; the user sees and can re-adjust the bubbled form, so do not also chat.send the same settings summary.' }),
    ],
  ),

  g(
    'agentSchedule',
    'Agent scheduled starts',
    'Role layer ONLY: schedule this agent to start itself later (api.agentSchedule.list / create / cancel).',
    `Scheduled starts: the current agent starts itself once or multiple times at a future time. Role layer only; each agent's schedules are independent and belong to that agent.
- purpose is required for every start (what to do when it fires);
- two modes, pick one:
  1. Interval: count (number of starts) + intervalMinutes (minutes between starts); optional firstAt (first start time, defaults to one interval from now);
  2. One-off at a given time: at (ISO time / epoch ms) or date (YYYY-MM-DD) + time (HH:mm).
- When it fires, the host injects purpose as an instruction into this agent's role layer and starts a round; it does not go through the chat channel (no user or group message is produced).
- Use agentSchedule.cancel(id) to cancel.`,
    [
      a('list', 'agentSchedule.list()', 'List this agent\'s own scheduled starts and their state', 'Returns { ok, agentId, schedules: [{ id, purpose, mode, count?, intervalMinutes?, at?, runs, nextAt, status, summary, lastError? }] }. Each agent only sees its own schedules.', `const { schedules } = await api.agentSchedule.list()`),
      a('create', 'agentSchedule.create({ purpose, mode?, count?, intervalMinutes?, firstAt?, at?, date?, time? })', 'Create a scheduled start for this agent', 'purpose is required (what to do when it fires). Interval mode: pass count (1..1000) + intervalMinutes (every N minutes), optional firstAt (ISO string / epoch ms); mode defaults to "interval" when at/date are absent. One-off mode: pass mode:"at" with at (ISO string / epoch ms) or date "YYYY-MM-DD" + time "HH:mm" (future local time). Returns { ok, schedule, summary, description } or { ok:false, error }.', `await api.agentSchedule.create({ purpose: "Review today's study plan and send a reminder", count: 3, intervalMinutes: 60 })
await api.agentSchedule.create({ purpose: "Tidy up this week's missed questions", mode: "at", date: "2026-12-20", time: "09:00" })`, { trap: 'purpose is mandatory — a schedule without a purpose is rejected; at/date+time must be in the future; only the role layer can call this; it does not post any chat message until you later decide to notify.' }),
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
    'Discipline: never guess api names or params from memory; call __help first. Use the matching group for app data; files.* is only for the goal files area / external files.',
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

/**
 * Register documentation from an execute API business module.
 * Existing group keys are merged by api full name (new docs replace the same api, new apis are
 * appended); new group keys are appended so prompt indexes and `__help()` pick them up.
 */
export function registerApiGroups(groups: readonly ApiGroupDoc[]): void {
  for (const group of groups) {
    const existing = API_GROUPS.find((g) => g.key === group.key)
    if (!existing) {
      API_GROUPS.push(group)
      for (const api of group.apis) {
        FULL_INDEX.set(api.full, api)
        GROUP_OF_FULL.set(api.full, group)
      }
      continue
    }
    for (const api of group.apis) {
      const index = existing.apis.findIndex((a) => a.full === api.full)
      if (index >= 0) existing.apis[index] = api
      else existing.apis.push(api)
      FULL_INDEX.set(api.full, api)
      GROUP_OF_FULL.set(api.full, existing)
    }
  }
}

/** Catalog passed to the execute kernel: decouples kernel execution from the global registry. */
export const defaultExecuteApiCatalog: ExecuteApiCatalog = {
  apiDocOf,
  apiGroupOf,
  renderRootHelp,
  renderGroupHelp,
  renderApiHelp,
}



