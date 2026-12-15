import type { PromptModule } from './ai/promptModules'
import type { LearnStore, WorkflowEntry } from './types'

/**
 * Workflows: task templates **not driven directly by one user message** (start lecture, recall,
 * author paper, super lab, ...).
 *
 * Two distinct things from method (learn/methods): method stores **executable code**, run by
 * the sandbox on the spot; workflows store **instruction text** — when triggered it enters the
 * context as one whole user message (hidden message, shown as a divider bar in the UI),
 * **never the system prompt**. This lets both hold:
 * - The system prompt stays goal-related only (prefix cache stable, see the note in
 *   buildTeacherSystem);
 * - Each workflow's instruction can be long and changed anytime; the cost lands only on the
 *   triggering turn.
 *
 * Three levels: **built-in** (shipped with the app, instruction in this file) / **global**
 * (cross-goal, follows the user, stored in state.json) / **goal-level** (available to the current
 * goal only, stored in the goal directory's workflow.json). Same-name same-level registration
 * overwrites — that is 'updating a workflow', same rule as method.
 */

/** Name cap: enough for 'pre-class warm-up start lecture'; prevents a slip pasting the whole instruction into the name */
export const WORKFLOW_NAME_MAX = 64
/** Per-instruction cap: same order of magnitude as a method function body (it enters the context whole on trigger, cannot be bigger) */
export const WORKFLOW_TEXT_MAX = 60_000

export type WorkflowTier = 'builtin' | 'global' | 'goal'

/**
 * A workflow's full face in the list. Built-in entries have three extras over registered ones:
 * host prep before trigger (prep), the placeholder list in the instruction (params), and whether
 * it can run directly from the list (runnable).
 */
export interface WorkflowRow extends WorkflowEntry {
  tier: WorkflowTier
  /**
   * Host prep before trigger, two kinds:
   * - 'ask': ring a bell. The first step of a question-type workflow is a form above the input
   *   box; the user cannot hear it while staring at the document — this bell makes it visible.
   * - 'show': ring too. The deliverable is right where the user is looking (error card, code
   *   block) (the spinner on the code block, then the lit 'run' button); one bell is enough,
   *   nothing else.
   *
   * The two tiers currently **behave the same** (both ring) — splitting them only labels the
   * workflow's interaction form: pops a form and waits for user action (ask), or just lays
   * things out (show). The other old approach ('ask' additionally switches the conversation bar
   * to main) was withdrawn along with api.ui.switchMain: the main bar belongs to the user.
   */
  prep?: 'ask' | 'show'
  /** {{placeholder}} list in instruction: the trigger side must fill these parameters */
  params?: string[]
  /** Whether it can run directly from the workflow list: authoring / grading need a dedicated entry (choose type/level / submit first); the list gives them no button */
  runnable: boolean
}

/* ---------- Built-in workflow instructions ---------- */

/**
 * 'Start lecture': content fill for an empty node (empty document on canvas clicking 'generate',
 * or automatic start lecture after node creation).
 *
 * **The instruction writes only 'what to do' and parameters** (function calls): the full flow
 * (list prerequisites, retrieve, warm-up, writing, ledger) lives in the system prompt's
 * 'built-in workflows and task procedures' section. The instruction does not repeat steps, only
 * gives this turn's specific parameters and boundaries.
 */
const TEACH_NODE_INSTRUCTION = ['## 使用「开讲」工作流。', '- 目标节点: {{target}}'].join('\n')

/**
 * 'Study outline': the **first turn** of a new goal — first judge whether this is 'long-term
 * study' or 'one-off task', then decide whether a knowledge tree is needed.
 *
 * Why this fork: users do not always create a goal to systematically learn a course. Having
 * the tutor read a code project, close-read a paper, understand an error report — these have
 * **no long-term route**; forcing an outline tree only yields a pile of empty nodes never opened,
 * and pushes the real deliverable (root node document) to second place. Task-type therefore
 * creates only the root node and root node document; the outline stays blank.
 *
 * The form is **not picked by user checkbox**, the tutor judges from the first message and
 * attachments; asking once is worth it only when both 'long-term / one-off' signals hold and
 * the two routes' deliverables differ a lot — repeated confirmation is more annoying than an
 * occasional wrong turn, and a wrong turn is easy to fix later (task-type can add an outline
 * anytime; extra empty nodes in study-type the user deletes themselves).
 *
 * Study-type deliverable is one study-route teaching document: the route is written directly
 * in the body, chapters declared via the learn entry, no pre-built empty node tree.
 */

/**
 * 'Generate structure': generate or rewrite a study-route teaching document for any node
 * (manual trigger — 'ask tutor to plan structure' on the structure page, or the workflow
 * list). Chapters in the route body are declared via the `unyra:learn` entry; no chapter
 * sub-documents are pre-built; clicking the entry jumps if a same-name node exists, otherwise
 * creates and generates.
 *
 * Division of labor with 'study outline': that one handles just the newly created overall goal;
 * this one handles all nodes (stage goals need a next level split, or the plan changes and needs
 * re-arrangement).
 *
 * The instruction writes only 'what to do': writing rules live in the system prompt's
 * 'built-in workflows and task procedures' section.
 */
const OUTLINE_INSTRUCTION = ['## 使用「生成结构」工作流。', '- 目标节点: {{target}}'].join('\n')

/**
 * 'Prerequisite outline': triggered by the document card right-click menu 'generate
 * prerequisite outline' (the old entry 'drag an empty outline card on canvas to connect
 * upstream' was retired along with placeholder cards).
 *
 * Division with 'generate outline': that plans 'how to learn further' for a node with a
 * settled direction; this sets 'what you must know before learning it' for a document not yet
 * broken down. General writing rules live in the system prompt's 'built-in workflows and task
 * procedures' section; the instruction writes only this turn's task and boundaries.
 */

/**
 * 'Generate classroom': generate a 16:9 canvas courseware for a classroom node (visuals + DOM
 * action flow + narration audio).
 *
 * Same discipline as other built-in workflows: the instruction writes only 'what to do' and this
 * turn's parameters — the course structure contract, the boundary between the two effect sets,
 * teaching style requirements all live in the 'generate classroom' section of the system
 * prompt's 'built-in workflows and task procedures'; structure details are fetched at runtime
 * from api.classroom.schema(). Teaching prose, API writing, and delivery contract were once all
 * squeezed into this instruction (prompt and instruction tangled); the agent invented a beats
 * field, treated data-anim names as action.verb, and the silent failure was impossible to
 * troubleshoot (split and fixed 2026-11-18).
 */
const CLASSROOM_INSTRUCTION = [
  '## 使用「生成课堂」工作流。',
  '- 目标课堂节点: {{target}}',
  '- 动笔前先 `await api.classroom.schema()` 与 `await api.classroom.sounds()` 对齐 course 结构契约、31 种组件、动效与音效库（动作列表字段名是 actions，不是 beats）；舞台构图、动效编排与音效审美纪律见系统提示词「内置工作流与任务规程」的【生成课堂】一节',
].join('\n')

/**
 * 'Author paper': type and difficulty are asked of the user by the Agent; after authoring, save
 * the paper file directly.
 *
 * Authoring flow and question JSON contract live in the system prompt's 'built-in workflows and
 * task procedures' section (read/write boundary in the api.exam set quick reference); the
 * instruction writes only this turn's decisions: what to test, what to ask, how to set the
 * time limit.
 */
const EXAM_INSTRUCTION = ['## 使用「出卷」工作流。', '- 目标节点: {{target}}'].join('\n')

/**
 * 'Grade paper': auto-triggered after submission, grades and writes wrong-answer explanation.
 */
const GRADE_INSTRUCTION = [
  '## 使用「阅卷」工作流。',
  '- 目标节点: {{target}}',
  '- 作答记录: {{attemptId}}（判分与错题讲解时都带上这个 attemptId——判分进行中学习者可能又交了别的卷子，不带它就可能判错对象）',
].join('\n')

/**
 * 'Super lab': ask what experiment / feature the user wants, then generate one interactive
 * super-doc.
 */
const SUPERLAB_INSTRUCTION = ['## 使用「超级实验室」工作流。', '- 目标节点: {{target}}', '- 超级文档: {{shell}}'].join('\n')

/**
 * 'Compact context': fold this conversation into a handoff summary (see learn/compact).
 *
 * Key difference: **the summary is written by you (the tutor) yourself**, not a host-spun
 * 'resend history then summarize' request — you can already see the whole context, just write
 * it. After writing, call api.compact to persist it into the session; it takes effect **after
 * this turn ends**: messages before that all go inactive, only this summary + later new messages
 * enter the context.
 *
 * So this instruction's focus is entirely on two things: **unfinished matters must be
 * high-fidelity**, and **do nothing else**.
 */
const COMPACT_INSTRUCTION = ['## 使用「压缩上下文」工作流。'].join('\n')

/**
 * 'Learn': the user selected a word in the body and clicked 'learn'.
 */
const EXPLAIN_INSTRUCTION = ['## 使用「了解」工作流。', '- 目标节点: {{target}}', '- 词条: {{term}}', '- 出现序号: {{occurrence}}', '- 选中原文: {{snippet}}'].join('\n')


/**
 * 'Browser operate': drive the built-in browser to complete a task for the user. It was
 * specialized into a workflow because the web is a **look-and-work** scenario; in ordinary
 * conversation the model tends to guess page content or look for a 'read text' shortcut — here
 * 'look = screenshot, act = simulated mouse/keyboard' is pinned as the only route, and the move
 * combo is packed into one execute (combo is the main source of browsing efficiency); effort
 * level is low (both recognition and decision are light).
 */
const BROWSER_USE_INSTRUCTION = ['## 使用「浏览器操作」工作流。', '- 目标节点: {{target}}'].join('\n')

/**
 * 'Images to PDF': when study material is scattered-page images / scans of one article, first
 * synthesize one article-level PDF, then create just one PDF file node — avoiding images
 * becoming topology nodes one by one, and avoiding referencing pure images causing extra
 * rendering.
 *
 * The actual grouping, page order, artifact landing, and node creation are executed by the
 * built-in work workflow `images-to-pdf`; here only the user's image list for this time is
 * given, and the boundary 'one PDF per article, one file node only' is pinned.
 */
const IMAGES_TO_PDF_INSTRUCTION = [
  '## 使用「图片转 PDF」工作流。',
  '- 图片路径（按页序）: {{images}}',
  '- 只合成一份文章级 PDF，只建一个 PDF 文件节点；不要逐张图片建 file 节点。',
  '- 同一篇文章的图片按阅读顺序排列；若分不清是否同一篇，先问一次用户。',
  '- 用 `api.workflow.get("images-to-pdf")` 核对参数后，`api.work.send({ workflow })` 派给 work；`title` / `parentId` 按当前上下文补。',
].join('\n')

/**
 * Built-in entry definition shape: no timestamp (they were not 'registered'), runnable may be
 * omitted (default runnable). Effort level once had per-item recommendation (effort) and the
 * user's three-state config; removed wholesale 2026-10-25: level is applied only from the global
 * slider (see learn/effortGuard).
 */
type BuiltinDef = Omit<WorkflowRow, 'tier' | 'runnable' | 'createdAt' | 'updatedAt'> & {
  runnable?: boolean
}


/**
 * 'Fix function plot': a ```plot in the document failed to render, triggered from the wrench on
 * the error card.
 *
 * Error reason, character range, and fence original text are all computed and brought by the
 * trigger side (LearnWorkspace's plotFixHandler): the range shares semantics with
 * doc.replace's params, and the agent fixes it in one replace — **no document read needed**,
 * and there is no such thing as 'rendering verification' (it has no render channel); the
 * acceptance criteria are the hard requirements listed below.
 */
const PLOT_FIX_INSTRUCTION = ['## 使用「修复函数图像」工作流。', '- 目标节点: {{target}}', '- 文档标题: {{nodeTitle}}', '- 报错原因: {{reason}}', '- 字符区间: {{range}}', '- 起止偏移: {{start}} 到 {{end}}', '', '失败围栏原文（原样，含首尾 ``` 标记）：', '```plot', '{{source}}', '```'].join('\n')

const BUILTIN_DEFS: BuiltinDef[] = [  {
    id: 'teach-node',
    name: '开讲',
    description: '摸底前置知识盲点后，生成针对性的教学文档',
    instruction: TEACH_NODE_INSTRUCTION,
    // Method flow lives in the system prompt's 'built-in workflows and task procedures' section; the typesetting recipe (doc-html)
    // is statically present with the system prompt — the first document is not a plain-text draft (learned on v0.5.8).
    params: ['target'],
    prep: 'ask',
    // Core deliverable is a teaching document: depth matters, but max's wait is not worth it
  },
  {
    id: 'outline',
    name: '生成结构',
    description: '生成或重写一篇学习路线教学文档，章节用点击学习入口声明（不预建子文档）',
    instruction: OUTLINE_INSTRUCTION,
    // Writing rules live in the system prompt's 'built-in workflows and task procedures' section
    params: ['target'],
    // Deliverable grows in the structure page (the user is mostly staring at it): ring once, do not steal main slot
    prep: 'show',
  },
  {
    id: 'classroom',
    name: '生成课堂',
    description: '为课堂节点生成 16:9 画布动态课件（画面、DOM 视觉动作与语音讲解流）',
    instruction: CLASSROOM_INSTRUCTION,
    params: ['target'],
    prep: 'show',
    runnable: true,
  },
  {
    id: 'exam',
    name: '出卷',
    description: '先问清类型与难度，再出一份带时限的试卷',
    instruction: EXAM_INSTRUCTION,
    params: ['target'],
    // It asks once itself first (type / difficulty), so no placeholder and runnable from the list
    prep: 'ask',
    // Stem and distractor quality directly affect learning; paper craft relies mostly on the instruction template; high is the balance of quality and wait
  },
  {
    id: 'exam-grade',
    name: '阅卷',
    description: '判分 + 针对错题写讲解（交卷后自动跑）',
    instruction: GRADE_INSTRUCTION,
    params: ['target'],
    // Someone must submit first: running blank from the list only yields 'no exam to explain'
    runnable: false,
    // Grading must be accurate, explanation quality matters; the grading comparison itself is mechanical, max's marginal gain is not worth the extra wait
  },
  {
    id: 'explain',
    name: '了解',
    description: '就正文里选中的那段文字写一条两三句的注解，划在正文上（选中文字 →「了解」触发）',
    instruction: EXPLAIN_INSTRUCTION,
    // Entry term, sequence number, and excerpt are all filled by the trigger side; running blank from the workflow list leaves no term to explain
    params: ['target', 'term', 'occurrence', 'snippet'],
    runnable: false,
    // Ring once, do not switch main slot: the deliverable draws beside the text the user is looking at
    prep: 'show',
    // The two-three-sentence annotation that appears on selection has the most obvious waiting feel
  },
  {
    id: 'superlab',
    name: '超级实验室',
    description: '问清想做什么实验，生成一份可交互的超级文档',
    instruction: SUPERLAB_INSTRUCTION,
    // Requirement-gathering and persistence procedure live in the system prompt's 'built-in workflows and task procedures' section; shell uuid is brought by the trigger side (canvas shell card)
    params: ['target'],
    prep: 'ask',
    // Generate interactive HTML/JS: complex code synthesis is the scenario with the biggest max payoff, the highest failure cost, and worth waiting for
  },
  {
    id: 'plot-fix',
    name: '修复函数图像',
    description: '文档里一个函数图像渲染失败时，按报错与区间一次改完（点错误卡片触发）',
    instruction: PLOT_FIX_INSTRUCTION,
    // Error, range, and original text are all computed and brought by the trigger side; running blank from the list has no plot to fix
    params: ['target', 'nodeTitle', 'reason', 'range', 'start', 'end', 'source'],
    runnable: false,
    // One bell is enough: the user clicked the error card, the fix result lands directly in the document
    prep: 'show',
    // Range and original text are all given, just replace accordingly; JSON validity relies on the acceptance checklist, not thinking depth
  },
  {
    id: 'compact',
    name: '压缩上下文',
    description: '把前面的对话折成一份交接摘要（旧消息随即失活）',
    instruction: COMPACT_INSTRUCTION,
    // api.compact's effective timing and parameter rule live in the system prompt's 'compact context' procedure
    // Compaction is excerpt-style rewriting: all material is in context, no extra reasoning needed
  },
  {
    id: 'browser-use',
    name: '浏览器操作',
    description: '替用户操作内置浏览器：截图看页面、模拟鼠标键盘完成任务',
    instruction: BROWSER_USE_INSTRUCTION,
    // Operating procedure and safety discipline live in the system prompt's api.browser set quick reference
    params: ['target'],
    // Whole-task look-and-work: recognition and decision are light — speed is browsing efficiency
  },
  {
    id: 'images-to-pdf',
    name: '图片转 PDF',
    description: '把同一篇文章的散页图片 / 扫描件合成一份文章级 PDF，只建一个 PDF 文件节点（不逐张建图片节点）',
    instruction: IMAGES_TO_PDF_INSTRUCTION,
    // Image list is given by the trigger side; running blank from the list leaves no images to synthesize
    params: ['images'],
    runnable: false,
  },
]

/** Built-in workflow id set: normalize validates registration keys, and the UI judges 'is it built-in' from it */
export const BUILTIN_WORKFLOW_IDS: ReadonlySet<string> = new Set(BUILTIN_DEFS.map((d) => d.id))

/* ---------- Host prep before trigger ---------- */

/**
 * What the host should do before a workflow triggers.
 *
 * One rule only: **prep-bearing ones ring a bell** (question-type forms need the user to look
 * up; display-type deliverables need him to know the result is in the conversation); ones without
 * prep (learn / outline / compact / grade) do not even ring — those were clicked by the user
 * himself, he is already looking.
 *
 * This **no longer switches the main slot** (originally only 'ask' did): the main bar belongs to
 * the user; after tab-ization, 'which side is in front' is his own choice, and stealing the
 * gaze is not worth doing from one workflow trigger.
 *
 * Extracted as a pure function so this rule has a place to pin down (see tests/workflows.test.ts):
 * written in useAgent's callback, it could only be verified by really running a turn.
 */
export function workflowPrep(prep: WorkflowRow['prep']): { beep: boolean } {
  return { beep: !!prep }
}

/**
 * Which prompt modules to inject when a workflow triggers:
 * A registered entry's prompt is its own procedure text, dynamically made into a module keyed
 * by wf:<id> (injected once per context; dedup done on the host side). Built-in entries'
 * procedures all live in the system prompt's WORKFLOWS_GUIDE, no longer injected (2026-11
 * full static prompt refactor: the built-in promptModule field retired along with the on-demand
 * injection mechanism). No registered prompt = empty.
 */
export function workflowModules(
  row: Pick<WorkflowRow, 'id' | 'name' | 'prompt'>,
): PromptModule[] {
  const out: PromptModule[] = []
  if (typeof row.prompt === 'string' && row.prompt.trim()) {
    out.push({ key: 'wf:' + row.id, title: row.name, text: row.prompt })
  }
  return out
}

/** Built-in workflow list (order = display order in settings; timestamp 0 — they were not registered) */
export function builtinWorkflowRows(): WorkflowRow[] {
  return BUILTIN_DEFS.map((d) => ({
    ...d,
    tier: 'builtin' as const,
    runnable: d.runnable ?? true,
    createdAt: 0,
    updatedAt: 0,
  }))
}

/* ---------- Registry pure logic ---------- */

const globalOf = (store: LearnStore): WorkflowEntry[] => store.workflows?.global ?? []
const goalOf = (store: LearnStore, goalId: string): WorkflowEntry[] =>
  goalId ? (store.workflows?.byGoal?.[goalId] ?? []) : []

/** Merge the three levels into one list: built-in first, then global, then goal-level (same-name ones cannot exist — deduped by name at registration) */
export function listWorkflowRows(store: LearnStore, goalId: string | null): WorkflowRow[] {
  const rows: WorkflowRow[] = builtinWorkflowRows()
  for (const e of globalOf(store)) rows.push({ ...e, tier: 'global', runnable: true })
  if (goalId) for (const e of goalOf(store, goalId)) rows.push({ ...e, tier: 'goal', runnable: true })
  return rows
}

/**
 * Find a workflow by id or name (case-insensitive — the trigger side's copy drifts in case,
 * same tolerance as method). Three-level lookup: built-in first, global next, goal-level last.
 */
export function findWorkflow(store: LearnStore, goalId: string | null, ref: string): WorkflowRow | null {
  const key = (ref ?? '').trim().toLowerCase()
  if (!key) return null
  return listWorkflowRows(store, goalId).find((r) => r.id.toLowerCase() === key || r.name.toLowerCase() === key) ?? null
}

/**
 * Create / overwrite a registered workflow (global or goal-level; built-ins cannot be created
 * or overwritten). Same-name same-level overwrites (that is an update); returns the new store
 * and final entry, with reason when validation fails.
 */
export function upsertWorkflow(
  store: LearnStore,
  tier: 'global' | 'goal',
  goalId: string,
  input: { name?: unknown; instruction?: unknown; description?: unknown; prompt?: unknown },
  at: number,
): { ok: true; store: LearnStore; entry: WorkflowEntry; updated: boolean } | { ok: false; error: string } {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  const instruction = typeof input.instruction === 'string' ? input.instruction.trim() : ''
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  if (!name) return { ok: false, error: 'wf.create 需要 name（工作流名，列表与触发都靠它指名）' }
  if (name.length > WORKFLOW_NAME_MAX) {
    return { ok: false, error: `工作流名最长 ${WORKFLOW_NAME_MAX} 字（收到 ${name.length} 字）` }
  }
  if (!instruction) {
    return { ok: false, error: 'wf.create 需要 instruction（触发时以 user 消息发出去的完整任务指令）' }
  }
  if (instruction.length > WORKFLOW_TEXT_MAX) {
    return { ok: false, error: `instruction 最长 ${WORKFLOW_TEXT_MAX} 字符（收到 ${instruction.length}），把步骤写精` }
  }
  // Procedure prompt (optional): if given, validate length; if omitted, keep the original one (omitting prompt on update ≠ clearing)
  let prompt: string | undefined
  if (typeof input.prompt === 'string' && input.prompt.trim()) {
    prompt = input.prompt.trim()
    if (prompt.length > WORKFLOW_TEXT_MAX) {
      return { ok: false, error: `prompt 最长 ${WORKFLOW_TEXT_MAX} 字符（收到 ${prompt.length}）` }
    }
  }
  const list = tier === 'global' ? globalOf(store) : goalOf(store, goalId)
  const existing = list.find((w) => w.name.toLowerCase() === name.toLowerCase())
  const entry: WorkflowEntry = existing
    ? {
        ...existing,
        instruction,
        description: description || existing.description,
        ...(prompt !== undefined ? { prompt } : {}),
        updatedAt: at,
      }
    : {
        id: 'wf_' + at.toString(36) + Math.random().toString(36).slice(2, 8),
        name,
        description,
        instruction,
        ...(prompt !== undefined ? { prompt } : {}),
        createdAt: at,
        updatedAt: at,
      }
  const nextList = existing ? list.map((w) => (w === existing ? entry : w)) : [...list, entry]
  const book = {
    global: tier === 'global' ? nextList : (store.workflows?.global ?? []),
    byGoal: tier === 'goal' ? { ...(store.workflows?.byGoal ?? {}), [goalId]: nextList } : (store.workflows?.byGoal ?? {}),
  }
  return { ok: true, store: { ...store, workflows: book }, entry, updated: !!existing }
}

/** Delete one registered workflow by id (looked up across global and every goal level); return the store unchanged when absent */
export function removeWorkflow(store: LearnStore, id: string): LearnStore {
  const key = (id ?? '').trim().toLowerCase()
  if (!key) return store
  const global = globalOf(store)
  const byGoal = { ...(store.workflows?.byGoal ?? {}) }
  let removedId: string | null = null
  let nextGlobal = global
  const hitGlobal = global.find((w) => w.id.toLowerCase() === key)
  if (hitGlobal) {
    removedId = hitGlobal.id
    nextGlobal = global.filter((w) => w.id.toLowerCase() !== key)
  }
  for (const [goalId, list] of Object.entries(byGoal)) {
    const hitGoal = list.find((w) => w.id.toLowerCase() === key)
    if (!hitGoal) continue
    if (!removedId) removedId = hitGoal.id
    const rest = list.filter((w) => w.id.toLowerCase() !== key)
    if (rest.length) byGoal[goalId] = rest
    else delete byGoal[goalId]
  }
  if (!removedId) return store
  return { ...store, workflows: { global: nextGlobal, byGoal } }
}

/**
 * Replace {{placeholders}} in the instruction with actual arguments; placeholders not given stay
 * as-is — that is a missing parameter written at registration time, and the trigger side (and
 * user) seeing it is better than silently replacing with an empty string.
 */
export function renderWorkflowInstruction(text: string, params?: Record<string, string | number>): string {
  /*
   * The standard semantics of optional parameters is 'omit the whole line when not given': a
   * placeholder appearing in a line that is **not in the parameter table** = its awaited argument
   * did not come, so this line does not enter the instruction (missing parameters are taught by
   * the prompt module to judge from context, instead of staring at a line of placeholder). The
   * criterion looks up by placeholder name before filling values — even a real double-brace
   * inside a parameter value is not false-matched.
   * The parameter table absent entirely (params omitted) = every placeholder went unwaiting;
   * lines are still omitted one by one — **never send {{placeholder}} to the model as-is** (the
   * caller forgot to pass args, the instruction degrades to a bare standard title).
   */
  const table = params ?? {}
  const lines = text.split('\n').filter((line) => {
    for (const m of line.matchAll(/\{\{(\w+)\}\}/g)) if (!(m[1] in table)) return false
    return true
  })
  return lines.join('\n').replace(/\{\{(\w+)\}\}/g, (whole, key: string) => (key in table ? String(table[key]) : whole))
}

/**
 * Validate a registered list on read-back: drop entries with a wrong field shape, keep the first
 * of same-name ones (a hand-made duplicate shows two identical rows in the list, and on trigger
 * it is unclear which one).
 */
export function normalizeWorkflowEntries(raw: unknown): WorkflowEntry[] {
  if (!Array.isArray(raw)) return []
  const out: WorkflowEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const m = item as Record<string, unknown>
    const name = typeof m.name === 'string' ? m.name.trim().slice(0, WORKFLOW_NAME_MAX) : ''
    const instruction = typeof m.instruction === 'string' ? m.instruction : ''
    if (!name || !instruction) continue
    if (out.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue
    out.push({
      id: typeof m.id === 'string' && m.id.trim() ? m.id : 'wf_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      name,
      description: typeof m.description === 'string' ? m.description : '',
      instruction,
      // Procedure prompt (for dynamic injection, see workflowModules): omit this block when shape is wrong
      ...(typeof m.prompt === 'string' && m.prompt.trim() ? { prompt: m.prompt } : {}),
      createdAt: typeof m.createdAt === 'number' ? m.createdAt : Date.now(),
      updatedAt: typeof m.updatedAt === 'number' ? m.updatedAt : Date.now(),
    })
  }
  return out
}
