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
    '执行控制',
    '顶层函数，不挂在某个组下，按名直接调用（本 role 放行的在下面逐条列出）。',
    `这一组不是对象，直接写在 api 上（不挂组名）：跨组的执行控制原语。ask 支持联动表单与画像写入，fetch 是 web.fetch 的别名（数组 = 并发批量），see 能看图与 PDF 指定页——逐条签名与边界见下；下面没列的就是你调不到的。`,
    [
      a('help', 'help()', 'api 集总览', '任何时候都能调。返回的是组名与一句说明，不含具体签名；具体用法用 api.<组>.__help()。', 'const overview = await api.help()'),
      a(
        'pathlist',
        'pathlist()',
        '拿一份应用相关路径清单（一整段文本，缩进即父子目录）',
        '注册在册的那几处：用户目录、数据根、每个目标的目录、当前目标、当前 agent、agent 的 skills 目录、当前目标的 workspace。' +
          '返回的是**纯文本**：首行 `prefix: ...` 是公共前缀，其余一行一条 `名称: 余段  # 用途说明`，缩进（两空格一级）表示父子目录，子行只写父行之后的余段。' +
          '拼绝对路径 = prefix + "/" + 该行及其所有祖先行的余段依次相接；余段是 `.` 表示就是 prefix 本身——一份清单只花几十个 token。' +
          '值永远现算：切目标、换会话、换 agent 之后下一次调就是新的。拿到路径就能直接喂 files.* / process.*。',
        `const tree = await api.pathlist()
// prefix: C:/Users/me/AppData/Roaming/unyra
// root: .  # unyra 数据根（users 的父目录）
// user: users/u1  # 当前用户的数据目录
//   agent: agents/tutor  # 当前 agent 目录
//     skills: skills  # 外部 skill 目录
//   goals: goals  # 全部目标的父目录
//     goal: g1  # 当前目标目录
//       workspace: workspaces  # 工作区父目录`,
        { trap: '首行是 prefix，其余行是相对父行（不是相对 prefix）的余段；`.` 表示 prefix 本身' },
      ),
      a('wait', 'wait(ms | { seconds })', '等一段时间再继续', '等异步结果、等页面加载、等用户操作时用；上限 120 秒。纯计算不要用它拖时间。', 'await api.wait(800)'),
      a(
        'ask',
        'ask({ title?, questions })',
        '弹结构化表单并阻塞到用户作答',
        '题目类型 single / multiple / short；options 2~8 项；when 做联动；userInfo 让答案直接写进画像。用户取消回 cancelled:true，超时回 timedOut:true。work 也能用：表单借所属 role 身份出现在对应通道的 ask 气泡，带倒计时，不经过 role 的头脑。',
        `const r = await api.ask({
  title: '确认难度',
  questions: [{ type: 'single', prompt: '这次想练哪一档？', options: ['基础', '进阶', '挑战'] }],
})`,
      { trap: '题项字段必须叫 prompt（不是 key / label / title）；single / multiple 的 options 是 2~8 项，写字符串或 { label, value }。用户取消回 { cancelled: true }，超时回 { timedOut: true }——先判这两个再读答案；需求方向 / 范围 / 难度拿不准时先 ask，不要猜' },
      ),
      a('tiktok', 'tiktok()', '响一声系统提示音', '需要把用户视线叫回来时用；不要连续响。', 'await api.tiktok()'),
      a('compact', 'compact({ summary, tasks? })', '提交上下文交接摘要', '只在本轮是压缩轮时调用；summary 是交接摘要内容，tasks 是未完成事项。本轮结束后旧消息才失活。', `await api.compact({ summary: '## 已讲清\\n- 极限的定义', tasks: ['继续讲夹逼定理'] })`, { trap: '只在压缩轮调用；本轮结束后旧消息才失活，别重复调用、别把摘要复述给用户' }),
      a('fetch', 'fetch(url | { url } | urls[], { maxChars? })', '抓网页并转 Markdown（web.fetch 的别名）；数组 = 并发批量', '与 api.web.fetch 完全等价，提示词里教的就是这个名字。回 { ok, title, content, error? }，失败不抛异常，先判 ok；批量给数组（一次最多 5 篇，回 { ok, results: [...] }，一篇失败只标记它自己）；maxChars 直接截好，省掉自己 slice。', `const pages = await api.fetch([url1, url2], { maxChars: 6000 })`, { trap: '数组 = 并发批量（一次最多 5 篇）；失败不抛异常，先判 r.ok 再读 content' }),
      a(
        'see',
        'see(url | "moji:static/<uuid>" | 本地路径 | base64 | { url?, base64?, mime?, name? } | { pdf?, page?, name? })',
        '看一张图或一份 PDF 的指定页（附在你的下一步里）',
        '需要亲眼看一样东西时用：网页或接口里发现的图片链接、资源库引用 moji:static/<uuid>（或已入库图片 uuid）、工作区/本地图片相对路径、代码/文件里的 base64 图片、工作区文件里的 data URL、' +
          '论文/讲义/扫描件 PDF 里的图表与排版。图片走图像通道（与看图 api 同一机制），回执本身不含图片内容，' +
          '不要把 base64 写进返回值。图片收五种写法：http(s) 图片地址、资源库引用 moji:static/<uuid>、资源库 uuid 或工作区图片相对路径、data:image/...;base64,...、裸 base64（按 mime 参数或魔数认格式）。' +
          '**看 PDF 用 { pdf, page }**：pdf 收 http(s) 地址、资源库引用 moji:static/<uuid>' +
          '或相对用户的文件路径；page 从 1 起，单个或数组（一次最多 4 页），省略看第 1 页——只渲染页面为图，不提供文字层；' +
          '个别字体未内嵌的 CJK PDF 可能缺字。图片上限 12MB、PDF 上限 32MB，过大的图先压缩到长边 1568 再入库；' +
          '同内容的图自动复用资源库已有那条。多页内容逐页调，先看你最需要的那几页。',
        `const r = await api.see('https://example.com/chart.png')
if (r.ok) { /* 图片已在你的下一步里，直接描述它即可 */ }
const s = await api.see('moji:static/<uuid>')
const p = await api.see({ pdf: 'moji:static/<uuid>', page: [1, 3] })`,
      { trap: '回执本身不含图片（图附在你的下一步里）；绝不把 base64 写进返回值；PDF 一次最多 4 页' },
      ),
    ],
  ),

  /* ---------- Learning data ---------- */
  g('node', '节点宇宙', nodeGroup.intro, nodeGroup.usage, nodeGroup.apis, nodeGroup.example),
  g(
    'memory',
    '记忆',
    '跨对话的记忆：工作记忆（本目标）/ 长期记忆（跨目标）的增删改查。记忆只属于当前 Agent 实体。',
    `记忆**不会自动进上下文**：需要时自己 list / get。两种类型分工明确，别混着用：
- type:'work'（工作记忆，默认）：这个目标里「发生了什么 / 要做什么 / 怎么做 / 过程怎么样 / 结果怎么样」。
  只有本目标的会话读得到；你觉得某条已经是负担了，直接 delete（不需要确认）。
- type:'long'（长期记忆）：聊天里对用户的印象、作息、重要约定。任何目标都读得到，
  删除要显式确认：api.memory.delete(uuid, { confirm: true })。
一条记忆一个主题：title 一行说清是什么，content 写细节，keys 给检索用的关键词。
同一条要补充就用 update 改，不要另开一条重复的。`,
    [
      a('list', 'memory.list({ type? }?)', '列记忆条目', '回 count / long / work 与每条摘要（不含全文）；type 可只列一类。', `const mem = await api.memory.list({ type: 'long' })`),
      a('context', 'memory.context({ scope?, maxChars? })', '一页纸：最近的几条记忆摘要', '开场先领一页（画像、路线这类跨轮不变的东西都在里面），省掉 list + 逐条 get 两步。scope: work（默认，本目标）| long；默认截到 600 字。', `const ctx = await api.memory.context({ scope: 'work', maxChars: 600 })`),
      a('get', 'memory.get(uuid)', '读一条记忆全文', '按 uuid 取 title / keys / content / 时间；看不见的条目按「没有」处理。', `const one = await api.memory.get(mem.items[0].uuid)`),
      a('create', 'memory.create({ type, title, keys?, content })', '新建一条记忆', 'type: work（本目标）| long（跨目标）；title 省略时取正文首行。', `await api.memory.create({ type: 'work', title: '本轮进度', keys: ['极限', '进度'], content: '讲完夹逼定理，下一轮做两道放缩题。' })`, { trap: '一条记忆一个主题；同主题补充用 update 改原条，别另开重复的' }),
      a('update', 'memory.update(uuid, { title?, keys?, content?, type? })', '更新一条记忆', '只改给了的字段；改 type 等于搬家（work ↔ long）。', `await api.memory.update(one.uuid, { content: '补充：放缩方向还会错。' })`),
      a('delete', 'memory.delete(uuid, { confirm? }?)', '删除一条记忆', '工作记忆直接删；长期记忆必须 { confirm: true }，否则回一句说明。', `await api.memory.delete(one.uuid)`, { trap: '长期记忆必须 { confirm: true } 才删得掉' }),
    ],
    `// 先看有哪些，再决定记什么
const mem = await api.memory.list()
if (!mem.items.some((x) => x.title === '用户的作息')) {
  await api.memory.create({ type: 'long', title: '用户的作息', keys: ['作息'], content: '习惯凌晨 1 点后学习，上午回消息慢。' })
}`,
  ),
  g(
    'schedule',
    '日程安排',
    '给用户排日程：列、新建、修改、完成、删除；到点由宿主响铃提醒。',
    `日程是**给用户的提醒**，不是你自己要执行的计划：写进去之后到点由宿主响铃、在顶栏弹出事项，
用户自己确认或让它隔一阵再提醒——你既不要替用户确认，也不要 sleep 等着它到点。
时间用 "HH:mm"，date 用 "YYYY-MM-DD"；date 省略就是今天（那个时间今天已过就顺延到明天，回执会说明）。
remindBefore 是提前多少分钟提醒，默认 0（准点）。
排之前先 api.schedule.list() 看今天已经有什么，同一件事别排两遍；一次别排一大堆。`,
    [
      a('list', 'schedule.list({ from?, to?, days? }?)', '列出一段日期里的日程', '默认今天起 7 天；回每条的 id / 日期 / 时间 / 标题 / 是否完成 / 提醒方式。', `const s = await api.schedule.list({ days: 3 })`),
      a('create', 'schedule.create({ title, date?, time, minutes?, remindBefore?, note? })', '安排一条日程', 'title 与 time 必填；date 省略=今天。minutes 是时长（只用于展示），remindBefore 默认 0。回 id 与提醒时刻。', `await api.schedule.create({ title: '复习夹逼定理', date: '2026-10-20', time: '19:30', minutes: 45, remindBefore: 10 })`),
      a('update', 'schedule.update(id, { title?, date?, time?, minutes?, remindBefore?, note?, done? })', '改一条日程', '只改给了的字段；done:true 等于标记完成（不再提醒）。', `await api.schedule.update(id, { time: '20:00' })`),
      a('complete', 'schedule.complete(id)', '标记完成', '完成之后不再提醒；这是「这件事办完了」的落账。', `await api.schedule.complete(id)`),
      a('remove', 'schedule.remove(id)', '删除一条日程', '不可逆；用户明确不要了才删。', `await api.schedule.remove(id)`),
    ],
    `// 排一条之前先看看今天已经有什么
const today = await api.schedule.list({ days: 1 })
if (!today.items.some((x) => x.title.includes('复习'))) {
  await api.schedule.create({ title: '复习夹逼定理', time: '19:30', minutes: 45, remindBefore: 10 })
}`,
  ),
  g(
    'tmp',
    '临时变量',
    '当前节点作用域的临时数据：大块中间结果、跨调用传递。',
    `tmp.* 按当前节点存放，不进上下文。适合把浏览器/搜索拿到的大 JSON 暂存起来，
只在编排里取用。不要拿它当长期存储——长期数据用 doc / state / res。`,
    [
      a('set', 'tmp.set({ key, value, ttlMs? })', '存一个临时值（异步，必须 await）', 'value 可以是任意可结构化克隆的值；ttlMs 到期自动清。`api.tmp.*` 在沙箱里都是 Promise：漏 await 的 set 仍可能靠副作用落盘，但 get 一定会拿到 Promise。', `await api.tmp.set({ key: 'searchRaw', value: results })`),
      a('get', 'tmp.get(key)', '取一个临时值（异步，必须 await 再 .value）', '回 { key, found, value }；没有时 found:false，不抛异常。**必须**写 `const { found, value } = await api.tmp.get(key)`；未 await 直接 `.value` 会得到 undefined，Worker 会给出明确报错。', `const { found, value } = await api.tmp.get('searchRaw')`, { trap: '漏 await 时拿到的是 Promise，不是 { value }；不要在未 await 的返回值上取 .value' }),
      a('has', 'tmp.has(key)', '是否存过', '回 { key, found }。', `const hit = await api.tmp.has('searchRaw')`),
      a('del', 'tmp.del(key)', '删一个临时值', '回 { key, deleted }。', `await api.tmp.del('searchRaw')`),
      a('list', 'tmp.list()', '列当前节点的临时值', '回 { items: [{ key, chars, remainingMs, ... }] }。', `const list = await api.tmp.list()`),
      a('clear', 'tmp.clear()', '清空当前节点的临时值', '回 { removed }。', `await api.tmp.clear()`),
    ],
  ),
  g(
    'exam',
    '考试（出卷 / 作答侧）',
    '出卷、读卷、判分、写错题讲解、删卷。',
    `试卷是 files 里的 .exam.xml + file 节点的 exam 查看器：出题直接用 api.exam.create({ title, kind, level, minutes, questions })，它会在目标 files 下落一份 XML 并把节点挂到当前知识点下；不要再用 api.node.create({ kind: "exam" })。
exam.* 同时管**作答侧**：交卷后 exam.read() 看作答，exam.grade(...) 判分，exam.explain(...) 写讲解。
读任何时候都能调；判分与讲解受阶段约束（有卷待收尾时不能删）。用户作答事实（answers/inputs/dwell/blurs）严禁改写。`,
    [
      a('create', 'exam.create({ title, kind, level, minutes, questions })', '新建一份试卷文件', 'questions 每项 { type, stem, options?, answer?, rubric?, points? }；会在 goals/{goalId}/files 下写 .exam.xml，并复用画布上的空试卷壳。', `await api.exam.create({ title: '极限小测', kind: 'quiz', level: 'medium', minutes: 0, questions: [{ type: 'single', stem: '……', options: [{ id: 'A', text: '……' }], answer: ['A'], points: 1 }] })`),
      a('read', 'exam.read(attemptId? | { attemptId?, offset?, limit? })', '读试卷与作答（默认分页）', '不给 attemptId 读最新一份；默认一次最多 30 题，回 questionPage.nextOffset 就继续读下一页。判分必须逐题读完再交 results；小卷一次给全。', `const paper = await api.exam.read({ limit: 30 })`, { trap: '50 题卷不会一次全回；看到 questionPage.nextOffset 非 null 时，用同一个 attemptId 带 offset 继续读，别直接判分' }),
      a('grade', 'exam.grade({ attemptId?, passed?, summary?, results })', '判分并落账', 'results 每项 { questionId, correct, score, maxScore, comment, by }；passed 决定节点是否标记已掌握。只改评价层，不改用户作答事实。', `await api.exam.grade({ passed: true, summary: '基础题全对，放缩方向还需巩固。', results: [{ questionId: 'q1', correct: true, score: 1, maxScore: 1, comment: '正确', by: 'agent' }] })`, { trap: '只写评价层（status / results / passed / summary / explanation）；用户作答事实（answers / inputs / dwell / blurs）严禁改写' }),
      a('rotateSheet', 'exam.rotateSheet({ sheetIndex?, degrees?, attemptId? })', '顺时针旋转整张手写答卷', '若用户拍照角度横置或颠倒，在裁切前将整张答卷转正（degrees 默认 90，可选 90/180/270）。转正后会自动在下一跳将正向图片附带回给模型确认。', `await api.exam.rotateSheet({ sheetIndex: 0, degrees: 90 })`),
      a('previewCrop', 'exam.previewCrop({ questionId, box, sourceImage?, attemptId? })', '裁切定位红框预检', '在原图上画出拟裁切的醒目红色线框并附带回传给模型视觉审查。模型审查是否存在题干截断、公式缺失或范围偏大/偏小，若不理想继续调整 box 再次预检，满意后再调用 cropAnswer 正式裁切。', `await api.exam.previewCrop({ questionId: 'q1', box: [120, 50, 480, 950] })`),
      a('cropAnswer', 'exam.cropAnswer({ questionId, box, sourceImage?, attemptId? })', '裁切手写答案并贴在对应题目上', '将手机拍摄答卷中的特定题目手写区域裁切下来，贴在对应题目上回看。box 为 [ymin, xmin, ymax, xmax]（0~1000 范围，如 [120, 50, 480, 950]）或 { x, y, width, height }。', `await api.exam.cropAnswer({ questionId: 'q1', box: [100, 50, 450, 950] })`, { trap: 'box 为 [ymin, xmin, ymax, xmax]（0~1000）；正式裁切前先 previewCrop 红框预检' }),
      a('explain', 'exam.explain({ content, attemptId? })', '写错题讲解', '判分之后的第二步，落在同一次作答记录上；content 是 Markdown 讲解，写完自动打开那份记录文件。', `await api.exam.explain({ content: '## 错题解析\\n\\n第 2 题错在……' })`),
      a('delete', 'exam.delete({ id? })', '删一份没考过的卷子', '考过的卷子是学习记录，agent 删不掉；只清理空卷/废稿。', `await api.exam.delete({ id: 'ex_xxx' })`),
    ],
  ),
  g(
    'fileSpec',
    '文件内容生成说明库',
    '告诉 agent 每种文件该怎么写：结构 schema、写法步骤、最小样例，以及写完后怎么自检。',
    `画布上的文件节点「内容生成」按钮只负责把任务派给 agent；真正动笔前先查这里。
指令里的 doc= 是来源教学文档；课堂 / 超级文档按它二次创作，不从课堂壳的 parentId 猜。
role 层只开 list（清单：类型 / 扩展名 / 一句话）；work 层才有 get（完整 schema / 写法 / 样例）与 validate（格式自检）。
同一轮对话里已经取过同一类型说明就沿用，不要反复 get。
写入一律回到文件节点当前 url 指向的真实文件，不新建文件、不改节点 id / 连线；写完必须 validate，有 errors 先修再复验；交付前回读节点，文件名可能按内容标题自动改名。`,
    [
      a('list', 'fileSpec.list()', '列出可生成内容的文件类型', '只回 id / label / extensions / summary，不含详细 schema；role 层可调。', `const { specs } = await api.fileSpec.list()`),
      a('get', 'fileSpec.get(id)', '取某类文件的完整写法', '回 schema / guide / example / validator。id 从 list 里取，如 exam / superdoc / classroom / markdown / txt / tex / word / html。work 层可调；role 层会被拦，需先 api.work.send 派给 work。', `const { spec } = await api.fileSpec.get('exam')`, { trap: '只支持清单里的 id；同一轮已经查过同类型说明不要重复调用' }),
      a('validate', 'fileSpec.validate({ id, url | node | content })', '生成完成后校验内容格式', 'url 优先；不想自己跟路径就传 node（节点 id / 路径 / 「当前」），校验器自己读节点当前 data.url——写文件后内容标题会自动改名，拿旧 path 校验必然找不到文件。只有临时内容时才传 content。返回 ok / valid / errors / warnings / stats / summary。校验不通过必须修文件后复验。Word 只检查文件大小。', `const check = await api.fileSpec.validate({ id: 'exam', node: '6c45e5b4-c710-48f7-bb93-7ce42fa616fd' })`, { trap: 'url / node / content 至少传一个；errors 非空就是没通过；文件不存在时先看回执里的自动改名提示' }),
    ],
  ),
  g(
    'userInfo',
    '学习者画像',
    '昵称、年龄、教育程度、专业背景、当前身份、技能等。',
    `画像不进系统提示词；要贴合这个人时自己 get 一次。update 是增量语义，
只写传进来的字段。头像是展示字段，不从这里读写。`,
    [
      a('get', 'userInfo.get()', '读学习者画像', '回给模型看的那份（不含头像）；没有当前用户时回 error。贴合个人讲解前先取一次。', `const me = await api.userInfo.get()`),
      a('update', 'userInfo.update({ 字段: 值 })', '增量更新画像', '认不出的字段会逐条说明；不要一次传一堆没把握的值。', `await api.userInfo.update({ major: '计算机科学', level: '本科' })`),
    ],
  ),
  g(
    'method',
    '持久化函数',
    '目标级可执行函数源码：列表、创建/覆盖、删除、调用。',
    `method 存的是可执行代码，name 就是身份，同名 create 即覆盖。
超级文档里的按钮也只能通过 api.method.call 干活。`,
    [
      a('list', 'method.list()', '列已有函数清单', '回名字、体量与更新时间，不回源码；调用前先看有没有同名函数。', `const fns = await api.method.list()`),
      a('create', 'method.create({ name, code })', '新建/覆盖函数', 'code 是匿名函数源码，第一个参数是 api；创建时编译校验。返回 id / parameters / callWith。', `await api.method.create({ name: '统计句号', code: '((api, path) => { const d = await api.files.read(path); return (d.content.match(/。/g) ?? []).length })' })`, { trap: 'code 第一个参数是 api，但 method.call 时**不要传 api**：method.call("名", 其余实参)；create 回执的 callWith 就是正确写法' }),
      a('delete', 'method.delete(name)', '删除一个持久化函数', '不可逆；正在被超级文档按钮调用的函数删掉会失效，删前告知用户。', `await api.method.delete('统计句号')`),
      a('call', 'method.call(name, ...args)', '执行函数', '宿主自动注入 api；...args 从函数第二个参数开始，不要手动传 api。返回不可克隆的值会折成说明，不会让整批 execute 失败。', `const n = await api.method.call('统计句号', '极限')`, { trap: 'method.call 的第一个实参是函数名，第二个才开始对应函数声明里的 api 之后的参数' }),
    ],
  ),
  g(
    'workflow',
    '工作流（只读）',
    '查看本 agent 已注册的工作流定义：参数声明 + todo 模板。不能创建、删除或触发。',
    `工作流不是提示词，也不会自动执行。role 与 work 都只读 \`list\` / \`get\`：
role 用它决定派哪条规程，work 用它读参数与 todo 模板后真正执行；
真正执行要调用 \`api.work.send({ id, workflow: { id, params } })\`（role 侧），
由 work 侧构建 task。`,
    [
      a('list', 'workflow.list()', '列当前 Agent 认领的工作流', '回全局注册表里归当前 Agent 实体认领的条目；不同 Agent 看到的不一样。', `const flows = await api.workflow.list()`),
      a('get', 'workflow.get(id)', '看一条工作流的完整定义', '回 id / name / description / params / todoList；参数与模板都在这里。带 `default` 的参数可省略，没 default 的必须给。', `const flow = await api.workflow.get('learning-path')`),
    ],
  ),
  g(
    'task',
    '任务清单',
    'work 专属：创建 / 查看 / 增删改 todo，完成后提交 task。',
    `task 属于当前 work 会话；未提交的 task 会阻塞新的 task.create 与工作流派发，
并在 work 提前收口时触发系统强制唤醒（最多 5 次）。
todo 字段：index（从 0 开始）、title、description、flag（true=已完成）、comment。
task.submit 默认要求全部 todo 完成；\`force:true\` 可强制提交。`,
    [
      a('create', 'task.create({ title?, description?, todos? })', '创建当前 task', 'todos 可为字符串或 { title, description?, flag?, comment? }；已存在未提交 task 时失败。', `await api.task.create({ title: '整理结构', todos: ['读文档', '写章节'] })`),
      a('list', 'task.list()', '列当前 task 的 todo', '回 { ok, task, todos, progress }；清单只在顶层 todos 给一份（task 里不再重复）。没有 task 时 task=null、progress="0/0"。长 todo 的 title / description / comment 会截断，title 被截断时另给 detail 全文——省上下文，不丢定位。', `const t = await api.task.list()`),
      a('add', 'task.add(todo)', '追加一个 todo', 'todo 至少要有 title；index 自动追加到末尾。', `await api.task.add({ title: '自检遗漏' })`),
      a('delete', 'task.delete(index)', '删除一个 todo', '删除后剩余 todo 自动重排 index。', `await api.task.delete(1)`),
      a('update', 'task.update({ index, title?, description?, flag?, comment? })', '更新 todo 或标记完成', 'flag:true 才标记完成；comment 只是备注，不会自动完成，也不会把 flag 一起改。只改传入字段。回执只含 index、flag、progress 与本次真正变化的字段，不重发整份 task。', `await api.task.update({ index: 0, flag: true, comment: '已核对' })`),
      a('submit', 'task.submit({ force? })', '提交当前 task', '默认要求全部 todo 完成；force:true 强制提交。提交后 task 不再阻塞 work。成功回执只含 status、submittedAt、progress、forced/pending，不重发整份 task。', `await api.task.submit()`),
    ],
  ),
  g(
    'delivery',
    '交付登记',
    '把这一轮的文件变动与参考引证登记到消息底部（一行一条，溢出省略）。role 专用；work 的交付随 host.send 一起回传。',
    `只在**确实交付了东西**时调：写完或改完文档、讲义、结构、试卷、工作区文件之后登记一次。
交付账是 \`files\` + \`sources\` 两份清单：文件逐条进 \`files\`，正文里**真正引用过**的外部来源逐条进 \`sources\`（title + http(s) URL）；**没有外部来源就传 \`sources: []\`**——纯本地创作只登文件不算缺来源，反过来也不许编 URL（沙箱会拒）。
没有交付物就不要调——空记录不显示，乱登记只会给用户添噪音。
role 账按当前一轮；多次登记会合并去重（路径 / URL 各自唯一）。work 不调本 API，它在 \`host.send({ delivery })\` 里一并交回。
这是给**界面**看的账，不是给 \`text\` 复述用的：\`text\` 里不必再抄一遍文件清单与参考来源。`,
    [
      a('submit', 'delivery.submit({ files?, sources? })', '登记本轮交付',
        'files: [{ path, action?: created|updated|deleted, note? }]；sources: [{ title, url }]（只收 http/https，可为 []）。**path 只认四种写法**：① 节点文档：数据树标题路径原样（如「微积分/极限」，不要自己拼 /教学、/讲义 之类后缀），并把回执里的 uuid 放进 nodeId；② 超级文档：回执里的 uuid（带 nodeId）；试卷 / 考试记录按导出路径原样登记（结尾为 /试卷 /考试 /试卷记录 /作答记录 之一）；③ 工作区文件：`@workspace/文件.ext`（该节点工作区）或 `@files/文件.ext`（目标文件区），必须带扩展名；④ 外部文件：只有目标之外的文件才用完整绝对路径（如 `C:/Users/…/报告.pdf`）。界面按写法分别打开文档 / 文件 / 试卷；**路径写错或目标已删 / 磁盘文件不在时，界面会把这一行降级成不可点的纯文本**。返回 { ok, files, sources, error? }；role 账按当前一轮。',
        `await api.delivery.submit({ files: [{ path: '微积分/极限', action: 'updated', note: '补了夹逼定理一节' }], sources: [{ title: '同济高等数学第七版', url: 'https://example.com/book' }] })`, { trap: '没有交付物就不要调；path 不要猜：节点写标题路径、工作区文件带扩展名、外部文件写绝对路径；定位不到会退化成纯文本' }),
    ],
  ),
  g(
    'web',
    '网页抓取与搜索',
    '抓网页转 Markdown、联网搜索并提炼摘要（创作类交付与涉网编码要查证，纯本地调试不用）。',
    `先想清楚该不该搜：创建目标 / 规划结构 / 写讲义 / 出试卷这类创作**要查证**权威资料；
纯算法、本地逻辑、调试自己的代码、格式转换、计算与整理这类确定性工作**不要搜**。
**例外：写的代码要调第三方接口或依赖协议 / 规范 / SDK 行为时必须搜**——查官方文档读原文再落笔，
接口行为猜不得。一次够用就停。
查证要真读原文：search 之后挑 1~3 篇最权威的用 fetch 读正文，只看着摘要下笔等于走个形式。
抓取失败不抛异常（{ ok:false, error }）；搜索默认 5 条，默认 contentMode:"snippet"（摘要级，不含正文）。
严禁把多个 query 的原始结果整段塞回上下文——先筛选字段再返回。`,
    [
      a('fetch', 'web.fetch(url | { url })', '抓网页转 Markdown', '与 api.fetch 同义；**8 秒硬超时**，超时或失败就换来源，不要对同一 URL 重试。创作类调研与涉网编码都用它读权威原文（摘要不算依据）。', `const page = await api.web.fetch('https://example.com/spec')`, { trap: '8 秒硬超时：失败就换来源，绝不重试同一 URL' }),
      a('search', 'web.search({ query, count?, contentMode? } | query, opts?)', '联网搜索', '回 { ok, results: [{ title, url, snippet, summary, rerank_score, authority?, content? }] }。默认 contentMode:"snippet"（只给摘要，不返回正文），要读原文用 web.fetch；确实需要在搜索回执里带正文才传 contentMode:"full"。宽泛词加领域限定词。**创作类交付（目标 / 结构 / 讲义 / 试卷）与涉网编码（接口 / 协议 / 规范 / SDK）要调**；纯算法、本地调试、计算、格式转换不要调。', `const r = await api.web.search({ query: '夹逼定理 教材 讲解', count: 5 })`, { trap: '默认只回摘要；正文用 web.fetch 读 1~3 篇最权威的，不靠搜索正文硬塞上下文' }),
    ],
  ),
  g(
    'browser',
    '智能体浏览器页签',
    '本 agent 作用域的网页页签：与用户网页共用文档区页签栏，只以 owner + agentId 隔离；在智能体页打开时进副栏，其他页静默落栏、不抢焦点。',
    `操作闭环：index（获取带 [id] 的语义索引大纲，穿透 Shadow DOM）→ text/inspect（展开深入读正文与状态）→ click/fill/press/scroll（居中滚动并派发完整用户动作）。
tabId 可省略，默认操作本 agent 最近活动的页签；目标支持索引里的编号数字（如 12）或 CSS 选择器。
只管理自己 api.browser.open 出来的页签：用户从地址栏开的网页、别的 agent 的页签都会被拒绝，登录态也各自隔离。
这是用户的真实登录会话：提交/支付/删除等不可逆操作先 api.ask 确认。`,
    [
      a('open', 'browser.open(url)', '在本 agent 作用域开网页页签', '纯关键词会当搜索词；返回 tabId。当前停在智能体页时会先切副栏再打开；不在智能体页时静默落进页签栏、不打断阅读。先 tabs 查重，别重复开同一网址。', "const tab = await api.browser.open('https://example.com')"),
      a('tabs', 'browser.tabs()', '列本 agent 的浏览器页签', '开工第一步；之后操作按 tabId 指名。只列当前 agent 作用域的页签，不列用户网页页签或别的 agent 的页签。', 'const tabs = await api.browser.tabs()', { trap: '只操作自己的作用域；用户正在看的网页页签不归智能体管' }),
      a('activate', 'browser.activate(tabId)', '设为本 agent 的活动页签', '目标网址已经开着就 activate，不要 open；只改 browser.* 的缺省目标，不切换文档区当前页签。', 'await api.browser.activate(tabId)'),
      a('close', 'browser.close(tabId | tabId[])', '关闭本 agent 的浏览器页签', '收尾时关掉中间搜索页/试错页；不碰用户网页页签。', 'await api.browser.close(tabId)'),
      a('index', 'browser.index(tabId?, opts?)', '获取页面语义索引大纲', '深度穿透 Shadow DOM 与 iframe，返回带 [id] 的压缩结构文本。正文区与模式化列表会自动折叠。', 'const page = await api.browser.index()'),
      a('text', 'browser.text(tabId?, target, opts?)', '深入读取节点文本', '用于解折叠正文区或抓取特定容器的完整文本，支持 { maxChars, offset } 分段。', 'const article = await api.browser.text(4)'),
      a('inspect', 'browser.inspect(tabId?, target)', '探测节点详细属性', '读取节点的 tagName、value、placeholder、href、checked、disabled 以及几何尺寸。', 'const info = await api.browser.inspect(3)'),
      a('click', 'browser.click(tabId?, target, opts?)', '智能点击节点', '自动平滑滚动居中并派发完整指针/鼠标事件序列，支持穿透 Shadow DOM。', 'await api.browser.click(12)'),
      a('fill', 'browser.fill(tabId?, target, text, opts?)', '智能输入文本', '支持原生输入框、React 受控 input 以及 contenteditable 富文本框；可选 { pressEnter: true } 敲击回车。', "await api.browser.fill(3, '高等数学', { pressEnter: true })"),
      a('type', 'browser.type(tabId?, target, text, opts?)', '逐字符按键仿真输入', '针对复杂 Shadow DOM 富文本框（如 B 站评论区），派发完整 keydown/beforeinput/input/keyup/IME 键序列。', "await api.browser.type(25, '真实评论内容')"),
      a('press', 'browser.press(tabId?, key, target?)', '模拟键盘按键', '敲击按键（如 "Enter"、"Escape"、"Tab"、"ArrowDown" 等）。', "await api.browser.press('Enter')"),
      a('scroll', 'browser.scroll(tabId?, opts?)', '滚动页面或容器', 'opts: { to: "top" | "bottom" } 或 { by: 像素 } 或 { target: 节点 }；返回 { atBottom }。', 'await api.browser.scroll({ by: 800 })'),
      a('query', 'browser.query(tabId?, selector, opts?)', '跨 Shadow DOM 全域检索选择器', '遍历所有 shadowRoot 返回匹配候选数组（每项带 id、text、href、rect、visible 等），一招解决多目标冲突。', "const btns = await api.browser.query('bili-comment-box >>> button')"),
      a('waitFor', 'browser.waitFor(tabId?, targetOrText, opts?)', '智能等待节点或文本出现', '轮询等待异步渲染的组件或提示文字出现（可配 timeoutMs），告别盲等。', "await api.browser.waitFor('bili-comment-box', { timeoutMs: 5000 })"),
      a('screenshot', 'browser.screenshot(tabId?, opts?)', '截取网页视图', '截取当前网页并存入静态资源库，返回 moji:static 访问地址；若带 target 则转为 DOM 元素长图。', "const pic = await api.browser.screenshot()"),
      a('toImage', 'browser.toImage(tabId?, target, opts?)', 'DOM 元素转图片/长图', '将指定元素转换为图片并存入资源库；自动隔离消除上方悬浮遮罩、吸顶头与弹窗（isolate: true）；超长文章自动拼接长图（full: true）。亦可调 elementImage。', "const pic = await api.browser.toImage('article', { isolate: true, full: true })"),
      a('toMarkdown', 'browser.toMarkdown(tabId?, target?, { saveTo? }?)', 'DOM 元素转 Markdown', '将指定 DOM 元素或正文区域转为 Markdown 文件，尽可能保留图片、公式、表格与列表；支持 saveTo 直接落盘工作区。', "const md = await api.browser.toMarkdown('article', { saveTo: '@workspace/article.md' })", { trap: '长文用 { saveTo } 直接落盘，避免撑爆上下文' }),
      a('elementImage', 'browser.elementImage(tabId?, target, opts?)', 'DOM 元素转图片（别名）', 'browser.toImage 的别名通道，方便记忆调用。', "const pic = await api.browser.elementImage(25)"),
      a('elementScreenshot', 'browser.elementScreenshot(tabId?, target, opts?)', 'DOM 元素转图片（别名）', 'browser.toImage 的别名通道。', "const pic = await api.browser.elementScreenshot('article')"),
      a('eval', 'browser.eval(tabId?, code, { saveTo? }?)', '页面上下文受控 JS 执行', '在访客页面环境中安全执行只读/枚举 JS 脚本并返回 JSON 结果，支持 saveTo 直接落盘工作区避免冲击上下文。', "const res = await api.browser.eval('return document.title', { saveTo: '@workspace/title.txt' })", { trap: '长文本结果用 { saveTo } 落盘工作区，别整段回上下文' }),
    ],
  ),
  g(
    'ui',
    '界面操作',
    '吐司、定位文档、滚动、截图、打开超级文档、受控 DOM。',
    `界面操作是「给用户看」的，不是数据读写。定位优先用 ui.point，
截图只在视觉必须亲眼看时用。`,
    [
      a('toast', 'ui.toast(message)', '弹一条吐司', '一句话，≤200 字；不要用它替代正式回复。', `await api.ui.toast('讲义已生成')`),
      a('point', 'ui.point(path?, tab?)', '打开并定位文档', '把教学文档或文件节点在文档区打开并定位；交付后指引用户看这里。', `await api.ui.point('极限')`),
      a('scroll', 'ui.scroll({ to?, by? })', '滚文档区', 'to: top/bottom；by: 像素。滚的是文档区，不是网页。', `await api.ui.scroll({ to: 'top' })`),
      a('screenshot', 'ui.screenshot()', '截文档区', '截图进资源库并挂到下一跳；只在视觉必须亲眼看时用。', `await api.ui.screenshot()`),
      a('superdoc', 'ui.superdoc(超级文档文件节点uuid) 或 ui.superdoc(宿主文档uuid, name)', '打开超级文档页签', '超级文档是 files 里的 .html + viewer=superdoc 的文件节点。写完文件后，用**单参**给这个文件节点自己的 uuid 让用户看到（node.create 回执里带的那个）。', `await api.ui.superdoc('b77079f4-…')`),
      a('dom', 'ui.dom(async (root) => { ... })', '受控 DOM 读写', 'root 提供 exists/count/query/text/attr/html/rect/click 等；只用于文档区。', `await api.ui.dom(async (root) => { return await root.text('h1') })`, { trap: '作用域只有文档区——浏览器页签里的网页不在内' }),
    ],
  ),

  /* ---------- Generic files and runtime ---------- */
  g(
    'files',
    '通用文件（受限）',
    '只用于工作区、静态资源与外部文件；不能读写应用数据。',
    `files.* 是通用文件系统，不是应用数据的入口。允许的范围：
- '@workspace/**'（当前节点的工作区，用户交付物首选）；
- '@files/**'（当前目标的文件区，文件节点引用的副本）；
- '@goal/static/**'（静态资源：文档引用的图片与附件字节）；
- 数据根之外、用户已放行的目录。
教学文档、meta、试卷、superdocs、chat.json、state.json、user.yaml、
workflow.json、method.json、reading.json 等应用数据一律走对应 api 组；
files.* 碰到它们会被拒绝，并提示该用哪一组。`,
    [
      a('read', 'files.read(path, { encoding?, offset?, maxBytes? }?)', '读真实文件', '只读非应用数据；文本支持 offset/maxBytes，二进制用 base64。', `const src = await api.files.read('@workspace/main.py')`),
      a('write', 'files.write(path, content, { encoding?, overwrite? }?)', '写真实文件', '父目录自动建；只写非应用数据。交付物默认写当前节点工作区。写 .exam.xml / .lesson.xml / 超级文档 HTML 会按内容标题自动改名：回执顶层的 url 就是改完后的权威路径（sync.renamed 说明这次改没改名），后续校验 / 交付都用它，不要再用写入时的 path。', `const w = await api.files.write('@workspace/notes.txt', 'hello')`),
      a('edit', 'files.edit(path, { replace?: { target, replacement, all? }, edits?, content?, start?, end? }?)', '改真实文件', '字符串替换用 replace: { target, replacement, all? }（target 是旧串、replacement 是新串，不是 replace+content）；多项编辑用 edits: [{ target, replacement }]；整段区间替换用 start/end（行号，1-based）+ content；只改非应用数据。', `await api.files.edit('@workspace/main.py', { replace: { target: 'print(1)', replacement: 'print(2)' } })`),
      a('list', 'files.list(path?)', '列一个目录的清单', '只列非应用数据目录；应用数据会被拒绝，用 api.node.list()。', `const items = await api.files.list('@workspace')`),
      a('stat', 'files.stat(path)', '查文件或目录的属性', '回大小、类型与时间戳；只查非应用数据。', `const st = await api.files.stat('@workspace/main.py')`),
      a('mkdir', 'files.mkdir(path)', '创建一个目录', '父级自动递归；只建非应用数据目录（`@workspace`、`@files`、外部目录）。', `await api.files.mkdir('@workspace/output')`),
      a('copy', 'files.copy(from, to, { overwrite? }?)', '复制文件或目录', '两端都必须是非应用数据；目标存在时按 overwrite 决定是否覆盖。', `await api.files.copy('@workspace/a.txt', '@workspace/b.txt')`),
      a('move', 'files.move(from, to)', '移动/重命名', '两端都必须是非应用数据；应用数据改名走节点通道（api.node.update）。', `await api.files.move('@workspace/a.txt', '@workspace/b.txt')`),
      a('delete', 'files.delete(path)', '删除文件/目录', '只删非应用数据；不可逆，先确认。', `await api.files.delete('@workspace/tmp.txt')`),
      a('download', 'files.download(url, path?)', '下载文件', '从网络下载远程图片、PDF或二进制数据直接保存至指定文件。', `await api.files.download('https://example.com/figure.png', '@workspace/figure.png')`),
      a(
        'imagesToPdf',
        'files.imagesToPdf({ images, output, title?, margin? })',
        '多张散页图片合成一份 PDF',
        'images 按**阅读顺序**给路径数组（PNG/JPEG）；支持 @workspace / @files / 绝对路径。每张图一页，按横竖自动用 A4 横/竖版等比居中；标题写入 PDF 元数据。产物只落一个 PDF，拓扑里只建一个 file 节点，禁止逐张图片建节点。',
        `await api.files.imagesToPdf({ images: ['@workspace/p1.png', '@workspace/p2.png'], output: '@workspace/文章.pdf', title: '文章标题' })`,
        { trap: '图片顺序就是页序；只支持 PNG/JPEG，WebP/GIF 先转格式。不要传目录，先 files.list 取文件。' },
      ),
    ],
  ),
  g(
    'process',
    '受控进程',
    '创建、启动、查询、停止、清理原生子进程。',
    `进程任务默认创建后不执行，start 才启动；生命周期与应用强绑定。
不要用 process 去读写应用数据——应用数据有专门 api；也不要用它绕过 files.* 的路径限制。
不可逆命令先 api.ask。
**杜绝睡眠盲等**：短命令首选 process.run（创建→启动→事件驱动等待→回传输出→清理一步到位）；等后台常驻服务（Dev Server 等）就绪用 process.wait(pid, { matchText: 'Local:' }) 精确等就绪字符串——**严禁用 api.wait(ms) 睡眠盲等**。`,
    [
      a('create', 'process.create({ command, args?, cwd?, env? })', '创建进程任务', 'cwd 必须在可访问目录内；创建后默认不跑。', `const p = await api.process.create({ command: 'python', args: ['main.py'], cwd: 'D:/work' })`),
      a('start', 'process.start(process_id)', '启动进程', '回 pid 与 running。', `await api.process.start(p.process_id)`),
      a('run', 'process.run({ command, args?, cwd?, env?, timeoutMs?, cleanup? })', '一键式运行短命令并等待完成', '适合 10 秒内能跑完的短命令：自动创建、启动、等完成、回输出、清理。超过一次 execute 的 15s 会被外层掐断，只剩「执行超时」；长任务改用 create + start + wait/output。', `const r = await api.process.run({ command: 'npx', args: ['tsc'], cwd: 'pelican-bike-3d' })`, { trap: '不要用 process.run 跑 dev server / 长构建；它等不到结束会被 execute 超时打断。用 process.create + start，再 process.wait(pid, { matchText })' }),
      a('wait', 'process.wait(process_id, { timeoutMs?, matchText? }?)', '事件驱动等待进程退出或就绪', '毫秒级精准唤醒，杜绝盲等；支持 matchText 匹配输出字符（针对后台常驻服务如 DevServer，就绪即返回且服务在后台保持运行）。', `const w = await api.process.wait(p.process_id, { timeoutMs: 30000 })`),
      a('status', 'process.status(process_id)', '查进程状态', '回 running / exitCode。', `const st = await api.process.status(p.process_id)`),
      a('output', 'process.output(process_id, { offset?, reset? }?)', '读取进程的标准输出与错误', '支持增量读（带 offset 续读）；长输出分段拿，不要一次全量。', `const out = await api.process.output(p.process_id)`),
      a('stop', 'process.stop(process_id, { timeoutMs?, force? }?)', '停止进程', '先温和后强杀；force 会丢未落盘内容。', `await api.process.stop(p.process_id, { force: true })`),
      a('list', 'process.list()', '列进程任务', '回当前 agent 有权访问的全部任务。', `const all = await api.process.list()`),
      a('get', 'process.get(process_id)', '进程详情', '回命令、参数、cwd、状态、退出码。', `const one = await api.process.get(p.process_id)`),
      a('delete', 'process.delete(process_id)', '销毁一个进程任务', '运行中的会先强杀再删；只是清理记录，不影响已落盘的产物。', `await api.process.delete(p.process_id)`),
    ],
  ),
  g(
    'mcp',
    'MCP 服务器',
    '连当前 Agent 挂载的 MCP 服务器（stdio / Streamable HTTP）：列工具、调工具、读资源、取提示词。',
    `work 层固定能力，role 层没有。服务器清单是这位 agent 自己目录下的 mcp.json
（绝对路径见 \`api.pathlist()\` 的 \`mcp\` 项），也可以在「智能体设置 → MCP」里可视化编辑；
连接由宿主复用，不要自己起子进程（那是 process.* 的事）。
只配了一台服务器时 server 可省略；配了多台必须显式指定——**传错 id 会直接报错并列出现有 id**，
不会静默落到某一台。列表类统一回 \`{ ok, server, items }\`，动作类统一回 \`{ ok, server, result }\`。
服务器没声明的能力（例如只有 tools 的服务器去调 resources）会在发请求前就回明确的能力提示。
工具清单**不做缓存**：每次 tools() 都向服务器现问（服务器热更新后下一轮就能看到）；
stdio 服务器冷启动常要 1s 以上（npx 拉包更久），默认超时 60s，可以先 ping 一下预热。
回执里只出现服务器 id / 名称 / 传输方式，**看不到 env / headers 里的密钥**。
未配置服务器时明确回 ok:false（不是空列表）：先去配 mcp.json，别反复重试。`,
    [
      a('servers', 'mcp.servers()', '列出本 Agent 配置的 MCP 服务器', '回 `{ ok, items: [{ id, name, transport }] }`，不含密钥；没有配置时回 ok:false 并给出配置入口。', `const { items } = await api.mcp.servers()`),
      a('tools', 'mcp.tools(server?)', '列出服务器提供的工具及其 JSON Schema', '回 `{ ok, server, items: [{ name, description, inputSchema }] }`；工具多时自动翻页（上限 5 页）；拿到 name 再 mcp.call。', `const { items } = await api.mcp.tools('filesystem')`),
      a('call', 'mcp.call(server, tool, args?) | mcp.call({ server, tool, arguments })', '调用服务器上的一个工具', 'args 就是工具的 arguments 对象。成功回 `{ ok, server, tool, result }`（result 即 MCP 的 content / structuredContent）；工具自己报 isError 时回 `ok:false`，错误文本在 error、原始回包在 result，并在 hint 里附可用工具名。', `const r = await api.mcp.call('filesystem', 'read_file', { path: 'D:/a.txt' })`),
      a('resources', 'mcp.resources(server?)', '列出服务器暴露的资源', '回 `{ ok, server, items: [{ uri, name, description, mimeType }] }`；服务器未声明 resources 能力会明确报错；读到内容用 readResource。', `const { items } = await api.mcp.resources()`),
      a('readResource', 'mcp.readResource(server, uri) | mcp.readResource({ server, uri })', '读一份资源的内容', 'uri 用 resources() 里给出的原样字符串；成功回 `{ ok, server, result: { contents } }`。', `const r = await api.mcp.readResource('filesystem', 'file:///D:/a.txt')`),
      a('prompts', 'mcp.prompts(server?)', '列出服务器提供的提示词模板', '回 `{ ok, server, items: [{ name, description, arguments }] }`；取模板用 mcp.prompt。', `const { items } = await api.mcp.prompts()`),
      a('prompt', 'mcp.prompt(server, name, args?) | mcp.prompt({ server, name, arguments })', '取一份提示词模板', 'args 按模板声明的 arguments 填；成功回 `{ ok, server, result: { description, messages } }`，要不要照做由你判断。', `const p = await api.mcp.prompt('memory', 'summarize', { topic: '本周' })`),
      a('ping', 'mcp.ping(server?)', '探活并顺带握手', '第一次调用会自动 initialize（stdio 冷启动可能要 1s 以上，默认超时 60s）；服务器不存在会报错，不会假成功。', `await api.mcp.ping('filesystem')`),
      a('close', 'mcp.close(server?)', '关闭与服务器的连接', '回 `{ ok, server, result: { closed } }`：closed:false 表示池里本来就没有这条连接。关掉后下次调用会重新握手。', `await api.mcp.close('filesystem')`),
      a('raw', 'mcp.raw(server, method, params?) | mcp.raw({ server, method, params })', '逃生口：直接递一条 JSON-RPC', '封装层出问题时的兜底，例如 `tools/list`、`tools/call`、`resources/read`；回 `{ ok, server, result }` 即原始 JSON-RPC result。不能用 initialize 与 notifications/（会破坏连接状态）。', `const r = await api.mcp.raw('filesystem', 'tools/list', {})`),
    ],
  ),
  g(
    'classroom',
    '课堂',
    '课堂域：course 结构契约（schema）、时间轴动词表（verbs）、组件与动效库（components / animations）、音效库（sounds）、静态体检（check）、自创注册。',
    `课堂域。写课件前**必调 schema()** 对齐 course 结构（动作列表字段名是 actions，不是 beats）；两套动效表严格分开：
- action.verb：时间轴逐条调度的动词（显隐 / 强调 / 位移 / 动画），白名单 classroom.verbs()；
- data-anim="名"：换幕挂载时播一次的入场动效，不受时间轴控制，清单 classroom.animations()；
- 音效库 classroom.sounds()：内置 WebAudio 合成音效 + doc-design/classroom-sound--*.tsx 外部音效，可在 visual.params.sfx 或 scene.sfx 中按需点缀；
- 课堂是连续类视频播放：没有 checkpoint、没有答题、没有需要点击才继续的互动；每句 speak 前先用 visual 把要讲的内容摆出来（必要时 blocking:true 或 wait），再开口；
- 课堂文件是 files/classrooms/*.lesson.xml：course 先用 classroom.xml(course) 序列化，再 files.write；读文件用 classroom.parse(xml)。node.create("classroom") 已停用，节点用 file + data.viewer:"classroom"；
- 写完 XML 交付前用 classroom.check({ xml }) 复查（XML 语法 + 结构体检一起跑）；
- 组件、动效或音效表达不了的场景，registerComponent / registerAnimation / registerSound 会写外部 TSX 模板文件。`,
    [
      a('schema', 'classroom.schema()', 'course 结构契约一次给齐（写课件前必看）', 'LessonCourse / LessonScene / 三类 action（speak / visual / wait）的完整字段与阻塞默认值、1920×1080 布局常量与预置舞台类、受控元素 id / data-hidden 语义、一份最小完整 course 示例（含开场介绍与结尾收束）。动作列表字段名是 actions，不是 beats。', "const s = await api.classroom.schema()", { trap: '动作列表字段名是 actions，不是 beats；节奏动效只能用 action.verb（verbs()），data-anim 是另一套入场表' }),
      a('xml', 'classroom.xml(course)', '把 course 序列化成 .lesson.xml 文本', '输出稳定、可手改的 lesson / scene / board / actions 标签语法；拿到 xml 后用 files.write 写入 @files/classrooms/<名字>.lesson.xml，再建 file 节点（viewer:"classroom"）。', 'const { xml } = await api.classroom.xml(course)'),
      a('parse', 'classroom.parse({ xml })', '把 .lesson.xml 解析回 course 并顺带体检', '用同一个解析器读文件；返回 course / warnings / audit。改 XML 前先 parse，避免在坏结构上继续写。', 'const r = await api.classroom.parse({ xml })'),
      a('check', 'classroom.check({ xml }) 或 ({ target })', '对课件做静态体检（不渲染画面）', '查 XML 语法、动词白名单、target 与元素 id 对号、字幕句号、每句字数、data-hidden 死锁、音效名合法性与无动效画面；新课堂直接传 XML，旧节点才传 target。', 'const r = await api.classroom.check({ xml })'),
      a('verbs', 'classroom.verbs()', 'action.verb 时间轴动词白名单', '回 state（appear / highlight / move / dimOthers 等 11 个状态动词）与 anime（riseIn / popIn / unfold / stamp / shimmer / spotlight / ripple 等动画动词）两张表，每个动词一行用途。讲解节奏里的显隐强调位移只能从这里选；data-anim 是另一套表（animations()）。', 'const v = await api.classroom.verbs()'),
      a('components', 'classroom.components({ source?, query?, tag?, detail? }?)', '查询可用教学组件（默认轻量清单）', '默认只回 tag / name / description / category，不回完整 example：31 条全量 example 会直接把回执顶到 32k。先按 query 选 3~5 个，再用 { tag: "ui-formula" } 取该组件的完整 example 与 defaultProps；detail:true 才回全部详情。', 'const list = await api.classroom.components({ query: "formula" })\nconst one = await api.classroom.components({ tag: "ui-formula" })'),
      a('animations', 'classroom.animations({ source?, query? }?)', '查询 data-anim 入场动效表', '返回全部可用 data-anim 动效（换幕挂载时播一次，不受时间轴控制）及其名称、分类、推荐音效与挂载示例。注意：这不是 action.verb 白名单（那是 verbs()）。', 'const r = await api.classroom.animations()'),
      a('sounds', 'classroom.sounds({ category?, query? }?)', '查询课堂音效库（内置 + 外部 TSX 音效）', '返回实时合成音效的名称、标签、分类（transition|accent|rhythm|feedback）、听感描述与推荐用法；外部音效来自 doc-design/classroom-sound--*.tsx。可在 visual.params.sfx、scene.sfx 中引用，传 none 可关闭自带音。', "const s = await api.classroom.sounds()"),
      a('registerComponent', 'classroom.registerComponent({ tag, name, description, source?, defaultProps?, example? })', '注册自定义教学组件（写外部 TSX 文件）', 'tag 必须以 ui- 或 x- 开头；会新建 users/{uid}/doc-design/classroom-component--{tag}.tsx 模板并热更新。默认模板直接生成 JSX component；要写完整 React 组件时传 source（TSX，export default { kind:\'classroom-component\', ..., component(props) { return <div>...</div> } }）。', `await api.classroom.registerComponent({ tag: 'ui-experiment', name: '实验展示卡', description: '展示实验器材与反应', source: '...' })`),
      a('registerAnimation', 'classroom.registerAnimation({ verb, name, description, keyframes?, duration?, easing?, source? })', '注册自定义动效（写外部 TSX 文件）', 'verb 为动效动词；会新建 doc-design/classroom-animation--<verb>.tsx 模板。keyframes 为 anime.js 关键帧对象或数组；传 source 可直接给完整 TSX。', `await api.classroom.registerAnimation({ verb: 'spiralZoom', name: '螺旋聚焦', description: '带轻微旋转的快速放大聚焦', keyframes: { scale: [0.3, 1], rotate: [-45, 0], opacity: [0, 1] }, duration: 600 })`),
      a('registerSound', 'classroom.registerSound({ name, label, description, category?, mood?, use?, source?, defaultDuration? })', '注册自定义音效（写外部 TSX 文件）', '会新建 doc-design/classroom-sound--<name>.tsx 模板。音效文件用 play(v, kit) 写 WebAudio：kit.tone({ f, d, peak, type, at, f2, wet }) / kit.noise({ filter, f, d, peak, at, f2, wet })，保存后热更新。', `await api.classroom.registerSound({ name: 'wood-chime', label: '木鱼清响', description: '木质短促的肯定反馈', category: 'feedback', use: '选择题答对' })`),
      a('unregister', 'classroom.unregister({ kind, id })', '注销外部注册项', 'kind = component / animation / sound；只删 doc-design/ 下对应的外部 TSX 文件，内置项不可删。', `await api.classroom.unregister({ kind: 'sound', id: 'wood-chime' })`),
    ],
  ),
  g(
    'design',
    '文档设计与排版',
    '文档排版配方组件查询与管理（component.list / get / register / update / delete）。',
    `文档设计域。排版结构化教学卡片首选 \`\`\`component 块。使用组件前用 api.design.component.list() 动态获取已注册组件清单；
若需查看组件标签结构、可用插槽（#slot）或属性，调 api.design.component.get(id 或 tag)；
需要自创新排版配方时调 register / update / delete。`,
    [
      a('component.list', 'design.component.list({ query?, source? }?)', '获取已注册的排版配方组件清单', '只暴露 id、tag、name 与简短 description 以节省 token；支持 query 过滤与 source 筛选（builtin/external）。亦支持 design.componet.list。', "const res = await api.design.component.list()"),
      a('component.get', 'design.component.get(idOrTag)', '获取详细的组件签名与插槽信息', '返回组件的 tag、name、description、slots、attrs、markdown、math、example 与 file。markdown 列出允许按 Markdown 解析的字段，math 列出按 LaTeX 公式渲染的字段；未声明的字段按纯文本处理。外部组件 file 指向 doc-design/ 下的 TSX 文件。亦支持 design.componet.get。', "const res = await api.design.component.get('Notice')"),
      a('component.register', 'design.component.register({ tag, name, description, markdown?, math?, source?, example?, slots?, attrs? })', '注册新的排版配方组件（写外部 TSX 文件）', '会新建 users/{uid}/doc-design/doc-component--{id}.tsx 模板并热更新，不写 localStorage。markdown / math 显式声明哪些插槽或属性参与 Markdown / 公式渲染。默认模板直接生成 JSX component，组件结构在文件里用 React 写；要自定义完整组件时传 source（TSX，export default { kind:\'doc-component\', ..., component(props) { return <div>...</div> } }）。亦支持 design.componet.register。', "const res = await api.design.component.register({ tag: 'Notice', name: '提示卡', description: '高亮重要提示', markdown: ['describe'], source: '...' })"),
      a('component.update', 'design.component.update({ id, name?, tag?, description?, markdown?, math?, source?, example?, slots?, attrs? })', '更新外部注册的排版配方组件', '更新 doc-design/ 下的外部 TSX 文件并热更新；内置组件不可修改。markdown / math 用来调整哪些字段参与 Markdown / 公式渲染。自定义 component 的组件必须传 source（完整 TSX 源码）。亦支持 design.componet.update。', "const res = await api.design.component.update({ id: 'c-custom-1', markdown: ['describe', 'item'] })"),
      a('component.delete', 'design.component.delete(id)', '删除外部注册的排版配方组件', '根据 id 删除 doc-design/ 下的外部 TSX 文件；内置组件受保护不可删除。亦支持 design.componet.delete。', "const res = await api.design.component.delete('c-custom-1')"),
    ],
  ),

  g(
    'agent',
    '智能体名录',
    'role 共用：api.agent.list() 只读查询已注册 agent 的 id / 名称 / 简介。',
     `想知道当前有哪些 agent、各自负责什么时先 list；返回当前已注册的全部 agent（内置 + 自由对话 + 外部）。
只读：不能改名、不能新建或删除 agent。`,
    [
      a('list', 'agent.list()', '列出已注册的智能体', '回 { agents: [{ id, name, bio }], count }；当前已注册的全部 agent（内置 + 自由对话 + 外部），内置在前、外部在后。', `const { agents } = await api.agent.list()`),
    ],
  ),

  g(
    'agentAdmin',
    '外部智能体管理',
    '女娲龟派出的 work 专属：创建 / 读取 / 修改 / 删除外部智能体（名称、简介、头像、提示词、API 追加、工作流、模型）。role 层调不到这一组。',
    `只操作 users/ 下的外部智能体，内置 id 一律拒绝。外部 Agent 创建后是空白基座：所有 Agent 共用的 role / work 执行基座与固有 API 保留，其余提示词、API、工作流都靠这里写入。
\`avatar\` 可传已有头像 id、外部目录相对路径，或 \`data:image/...;base64,\`（会自动落进该 agent 的 assets/）。
\`prompts\` 每项 { id?, name, layer: 'role'|'work', content }；\`content\` 必须用 XML 根标签包裹：role 层 \`<role_prompt>…</role_prompt>\`，work 层 \`<work_prompt>…</work_prompt>\`，根外不许有正文。写 prompt 必须遵守本 work 提示词里的《女娲龟提示词编写规范》：role 只写身份 / 职责 / 沟通 / 升级，work 只写输入 / 步骤 / 产物 / 约束 / 验收；不重写执行基座，不编造 API，不把内置角色原文照搬。\`apiAdditions\` 每项 { layer, group }；\`workflowDefs\` 用工作流定义结构。
删除不可逆（整目录含提示词与头像一起清），必须由用户明确同意后传 \`confirm: true\`。改完一定 \`get\` 回读核对。`,
    [
      a('list', 'agentAdmin.list()', '列出全部外部智能体', '回 { agents: [{ id, name, bio, avatar, promptCount, apiAdditionCount, workflowCount }], count }；只列外部，不列内置。', `const { agents } = await api.agentAdmin.list()`),
      a('get', 'agentAdmin.get(id)', '读一位外部智能体的完整配置', '回 { ok, agent } 或 { ok:false, error }；agent 含 id / name / bio / avatar / prompts / apiAdditions / workflowDefs / providerId / model / effort。', `const r = await api.agentAdmin.get('study-buddy')`),
      a('create', 'agentAdmin.create({ name, bio?, avatar?, prompts?, apiAdditions?, workflowDefs?, providerId?, model?, effort? })', '创建一位外部智能体', 'name 必填；目录 id 由名称安全化并自动避重。写盘成功后返回 { ok, agent }。创建即空白基座，其他配置都要显式传入。', `const r = await api.agentAdmin.create({
  name: '论文助手',
  bio: '帮我读论文、梳理方法与实验。',
  prompts: [{ name: '领域口径', layer: 'role', content: '优先核对论文原文，不拿二手博客当结论。' }],
  apiAdditions: [{ layer: 'work', group: 'files' }],
})`),
      a('update', 'agentAdmin.update(id, patch)', '修改一位外部智能体的配置', 'patch 可含 name / bio / avatar / prompts / apiAdditions / workflowDefs / providerId / model / effort；只覆盖给出的字段。名称、简介、头像会同步进外部目录的 agent.json；其余进 profile。', `await api.agentAdmin.update('study-buddy', { bio: '新简介', prompts: [{ name: '角色定位', layer: 'role', content: '……' }] })`),
      a('remove', 'agentAdmin.remove({ id, confirm: true })', '删除一位外部智能体', '整目录删除（agent.json / prompts / assets 一并清），不可恢复。confirm 必须为 true，而且调用前必须已经得到用户明确同意。', `await api.agentAdmin.remove({ id: 'study-buddy', confirm: true })`, { trap: '不可逆；没有用户明确同意不许调用；内置 id 会被拒绝' }),
    ],
  ),

  g(
    'work',
    '工作会话',
    'role 专属：list / status / stop / create / kill / send。把重活派给独立的 work 会话，role 只负责接口与交付。',
    `work 是 role 的工作层：每段 work 有独立上下文、独立系统提示词，没有人格，不直接面对用户。
**role 掌握多个 work，work 只对接创建它的这一位 role**。work 做完必须用 api.host.send 把结果交回 role；
role 收到 Work 通道消息后再决定怎么对用户/其他 agent 说。
新建 work 会从空上下文重新读材料、重新固化提示词；能接上的任务先用 list 找已有 work 续用，别重复开新会话。
status 回执行轨迹的 execute 标题与当前 task 清单（含每条 todo 的完成标记），不回工具参数与输出；要给 work 补上下文用 send，不要靠翻 status 拼过程。`,
    [
      a('list', 'work.list()', '列出本 role 的 work 会话', '回 { works: [{ id, name, nodeId?, status, runs, runtimeMs, lastActiveAt }] }；nodeId 是当前绑定的节点（未绑定就没有）。只列当前 role 自己的 work。id 是唯一寻址键，name 只用于显示。', `const { works } = await api.work.list()`),
      a('status', 'work.status(id)', '查看指定 work 的状态、当前 task 与最近轨迹', '回 { id, name, status, runs, runtimeMs, lastActiveAt, task?, recentExecutes: [{ at, title }], lastDelivery?, lastIssue? }。task 含 title / status(open|submitted) / todos（index、title、description、flag、comment）与来源；未创建 task 时没有该字段。recentExecutes 只含 execute 调用的标题（description），不含参数与输出。', `const s = await api.work.status("8f3a…")
const done = s.task?.todos.filter((t) => t.flag).length ?? 0`, { trap: 'status 不是对话记录：看不到 work 的中间输出，只能看状态、轮次、时长、execute 标题与 task 清单；入参是 id，不是显示名' }),
      a('stop', 'work.stop(id)', '强制停止当前 work 轮次', '中止正在跑的那一轮，保留 work 的上下文；之后可以再 work.send 续跑。', `await api.work.stop("8f3a…")`),
      a('create', 'work.create({ name?, nodeId? })', '创建 work 会话', 'name 只是显示名，可省略（省略时系统给 work-N）；nodeId 通常由宿主自动带上当前节点，也可显式指定。回执里的 id 才是后续 status / send / stop / kill 的寻址键。创建时固化该 role 的 work 系统提示词。', `const w = await api.work.create({ name: "调研-1", nodeId: "b9d4…" })
// 后续一律用 w.id，不用 w.name`, { trap: '先 list 看有没有能接上的旧 work；新建会从空上下文重读材料，别把小任务重复开成新会话；把回执的 id 记进 api.tmp' }),
      a('kill', 'work.kill(id)', '删除 work 会话', '先中止当前轮，再把会话与上下文一起删除；不可恢复。', `await api.work.kill("8f3a…")`, { trap: 'kill 是删除，不是停止；只想保留上下文续跑请用 stop。入参是 id' }),
      a('send', 'work.send({ id, text?, messageId?, workflow? })', '给 work 发任务、追问或派工作流', 'id 从 work.list() 或 work.create 的回执取；**不要用显示名**。text 是任务全文；messageId 可直接引用 role 会话里出现过的入站消息（用户发言、其他 role 的调研交付都算；通道抬头 id: 后面的信封 id 也可用），连同附件原样转发并标注来源。work 空闲就起一轮，运行中则排到跳边界注入。**workflow 传 { id, params }**：work 自动用模板+参数构建 task，带 default 的参数可省略、没 default 的必须给；该 work 已有未提交 task 时本次 send 直接失败，不会落消息或起轮。work 的实时进度由聊天界面在消息列表下方自动渲染，**不要把 work 状态写进对外 `text`**。', `await api.work.send({ id: "8f3a…", workflow: { id: "learning-path", params: { topic: "微积分入门" } } })`, { trap: 'messageId 只能引用当前 role 会话里的消息（含通道抬头 id）；workflow 只在没有未提交 task 时可用；work.send 只负责派活，不负责消息级状态展示。' }),
    ],
  ),

  g(
    'chat',
    '通道对话',
    'role 专属：chat.send 把对话发到用户 / Agent / Work / 群聊通道，可带附件；group 的 @ 只抄送上下文，mention 才是唯一激活开关，cc 是抄送名单。suggest 给用户下一步可点的建议，必须以用户口吻写。',
    `role 的所有外部消息都经通道：user（用户私聊）、agent（其他 role 私聊）、group（群聊）、work（自己的 work）。
每条入站消息由宿主标注来源与时间戳；chat.send 的 text 是**唯一对外内容字段**，不是思维过程。
**简短 / 详细同段**：交付物完成通知可在 text 里用单独一行 \`---\` 分隔：前面一句话口语化完成通知，后面写具体改动、索引名 / 标识符、专业术语与核验过程。聊天界面默认只显示分隔线前，用户可展开详细。只有用户目的是拿到额外交付物时才用；普通问答、寒暄、进度同步不要用；发给 work 时完整 \`text\` 一起交给 work。
**回复必须从最近一条入站消息的 channel 回去**：user 回 user；agent 回 agent（to=目标 role id）；group 回 group。
群聊里 **@ 不再激活任何 agent**：\`text\` 里可以 @ 多位（只 @ 本次确实参与过的人，不要广播），@ 只把消息抄进被 @ 者的上下文。
**汇报与抄送必须分开**：完成任务先**直接向用户汇报**（群聊 \`text\` 写 \`@用户 \`，私聊走 user 通道），不经过委派方 role 转达；同一结论再抄送委派方对齐上下文。抄送只让对方看见，不激活、不跑新一轮。
**群聊三种写法**：
1. **只汇报用户**：\`text\` 写 \`@用户 \`，不填 \`to\` / \`cc\` / \`mention\` → 一级主楼。
2. **汇报 + 抄送委派方**：\`text\` 同时写 \`@用户 \` 与 \`@委派方 \`，填 \`cc:["委派方roleId"]\`，**不填 \`mention\`** → @用户 决定落一级主楼，委派方只同步上下文。
3. **纯抄送（不面向用户）**：\`text\` 写 \`@委派方 \`，填 \`cc:["委派方roleId"]\`，不写 \`@用户\`、不填 \`mention\` → 跟随当前有效评论串，没有则一级主楼。
**要激活某位 role，必须传唯一的 \`mention: "<role id>"\`**，而且目标必须同时被 \`text\` 里的 \`@名字 \` 点到；一条消息只能有一个 mention，被 mention 的 agent 会启动一轮。带 mention 的派活开新任务串或续当前任务串；楼层没有显式字段，由 @用户 / mention / 当前串自动路由。用户消息的首个 @ 由宿主自动解析成 mention；agent 发群消息时不要指望 @ 本身能叫醒谁。旧 \`to\` 在 group 里兼容为 mention，新代码请显式写 mention。
**work 状态不进正文**：work 的运行 / 暂停 / 停止状态由聊天界面在对应 agent 最后一条消息下方自动渲染；不要在 \`text\` 里写 \`[标题](work: id)\`、work id、状态行或进度行。
**suggest（下一步建议）**：只随 user / group 对外消息，最多 4 条、每条 ≤60 字；界面会挂在消息气泡下方。点击后用户那句话会先填入输入框，再沿当前消息通道自动发回给你，所以每条都必须是**用户会说的话**（如「帮我把这一章的重点整理成提纲」「继续讲下一节」），不能写成你的回复、自问自答或正文摘要；不确定用户下一步想做什么就留空，不要凑数。
chat.send 到 work 通道等价于 work.send；到 user 通道不写 to。
**私聊来源的汇报 + 抄送（仅当任务由其他 role 委派）**：先 user 通道汇报用户；同一结论另发 agent 通道 \`to="委派方roleId"\` + \`silent:true\` 抄送（不写 @用户、不填 mention），不要让委派方替你转达。
**silent:true 用于进度汇报**：只允许 agent / group 通道，且必须有明确目标 role；消息会落进对方的通道流水与上下文，但**不启动对方一轮**。普通回复不要静默，否则对方不会回应；silent 不能与 mention 同用。
**deliveryFrom**：传一条消息 id，把那条消息上**此刻的整份结构化交付账快照**（files + sources）随本条消息转发；不是增量，也不与当前账合并。work 账按该 work 会话累计，role 账按当前一轮；Work 交付消息的 id 在来源元信息里，role 转给群聊/私聊时用它，不要自己重抄 files / sources。
chat.send 成功会回 \`{ ok:true, channel, id, to?, mention? }\`；看到 ok:true 后**禁止重复发送同一条消息**，失败才按 error 修正。
大段结果（调研原文、日志、JSON）放 \`extra:{title,text}\`，不要塞进 \`text\` 刷屏；用户可点开查看。`,
    [
      a('send', 'chat.send({ channel, to?, cc?, mention?, text, title?, suggest?, messageId?, deliveryFrom?, attachments?, extra?, final?, silent? })', '把对话发到指定通道', 'channel 取 user / agent / work / group；agent 要 to=role id，work 要 to=work 会话 id（不是显示名）；group 里 to 兼容为唯一 mention；cc 是抄送名单（string[]，可多位，`text` 必须逐个写 \`@名字 \`，不激活、不跑新一轮）；真正激活某位 role 只用唯一 mention="role id"（只能一个，且 `text` 必须 @ 同一个名字）。**群聊三态**：①只汇报用户=`text` 写 \`@用户 \`，不填 to/cc/mention，落一级主楼；②汇报+抄送委派方=`text` 写 @用户 与 @委派方、填 cc、不填 mention，落一级主楼，委派方只入上下文；③纯抄送=`text` 写 @委派方、填 cc，不写 @用户、不填 mention，跟随当前有效评论串，无串则一级主楼。silent:true 只允许 agent / group，只入上下文、不激活目标，不能带 mention；私聊来源先 user 通道汇报用户，再 agent 通道 to="委派方roleId" + silent:true 抄送；**final:true 表示这条是本轮最终对外回复**，宿主看到成功回执后不再把轮末正文自动补发；中间回执 / 进度 / 讨论不要加，且该标记只表示轮次是否说完，**与 deliveryFrom 的交付账无关，不代表有没有交付物**；**title 是卡头短标题，非必填，硬上限 10 个字符（超出截断）**：同一 agent 连续发多条时界面会把它们叠成卡牌，卡头优先显示 title，缺省用 01 / 02 序号；它只做索引，不替代正文。**suggest 是下一步建议（用户口吻）**：只随 user / group 消息，最多 4 条、每条 ≤60 字；界面挂在气泡下方，用户点一下会填入输入框并沿同一通道自动发回给你。写用户会说的话，不要写你的回复或正文摘要；不确定就留空。text 是唯一对外内容字段，交付物完成通知可用单独一行 `---` 分隔：前面一句话口语化完成通知，后面放具体改动 / 索引名 / 标识符 / 专业细节，界面默认只显示短句、用户可展开；普通对话不要用该分隔；attachments 可带图/文件：直接传字符串（moji:static 引用、workspace 路径或 http(s) 图片 URL）也接受，或传 `{ image|file, name? }` 对象；外链图片会先下载转存，最多 4 个。messageId 可引用当前 role 会话里出现过的用户消息（通道抬头 id: 后面的信封 id 也算）；界面会在消息上方显示引用条，点击可跳回原消息；**发到用户 / 群聊气泡的本轮交付账会自动挂载，不需要为了显示而手写 `deliveryFrom`**；`deliveryFrom` 只在转发来源消息上的整份交付账快照时使用（files + sources，不是增量）：work 账按 work 会话累计，role 账按当前一轮。extra={title?,text,format?} 放 `text` 之外的日志 / 原始结果 / 长 JSON，界面折叠展示。返回值至少含 ok；成功时含 channel 与消息 id，to 是实际投递的 role，mention 是实际激活的目标。', `await api.chat.send({ channel: "group", mention: "researcher", title: "核对来源", text: "@调研龟 三条来源已经核过。\\n---\\n1. 官网原文支持……\\n2. 第二条来源与官方口径冲突……\\n3. 引用位置：……", extra: { title: "待查来源", text: sourceList }, suggest: ["帮我把这三条来源整理成表格", "继续核对下一组来源"] })`, { trap: '群聊来源的任务不要走私聊委派；只有用户私聊发起的任务才走 agent 通道。@ / cc 只是抄送、不会启动对方，要激活必须带唯一 mention。silent 不是「不发送」：它只入上下文、不激活目标，普通回复别用。`---` 只用于交付物完成通知，不要把普通回答的结论藏进详细段。只有真正结束本轮时才加 final:true；一轮里可能先有回执或进度，最后那条最终回复才标 final。suggest 只给 user/group，必须以用户口吻写下一步；它不会替你执行，点了会作为用户消息发回来。' }),
    ],
  ),

  g(
    'host',
    '宿主交付',
    'work 专属：host.send 把任务结果交回所属 role。',
    `work 不直接面对用户，也没有资格给别的 role 发消息；它只有这一条回传通道。
交付写清结论、产物位置、没做成的部分；role 收到后才会对外说。
交付物与正文一体：有文件 / 来源就放在同一次 \`host.send\` 的 \`delivery\` 里，host 会把账挂到消息上，并在正文末尾追加「【交付清单】」告诉 role 这条消息可以用 \`deliveryFrom\` 转发。不要再单独登记交付。
一轮结束前没调用 host.send 时，宿主会把最后一段正文自动回传并标记 auto，便于 role 兜底。`,
    [
      a('send', 'host.send({ text, delivery?, messageId?, extra? })', '把交付发回所属 role（可带交付账）', 'text 是给 role 看的结论正文；delivery 固定为 { files?: [{ path, action?: created|updated|deleted, note?, nodeId?, goalId? }], sources?: [{ title, url }] }，与正文一并回传，work 会话内多次调用会按 path / URL 累计去重。path 只认四种写法：节点文档写数据树标题路径（从目标顶层节点逐级 / 连接，不要拼 /教学、/讲义），并把 node.create/update 返回的 uuid 放进 nodeId；新目标没有入口文档，rootNodeId=null 是正常状态，不要为了“挂根”另建根文档；超级文档写回执 uuid（带 nodeId），试卷 / 考试记录按导出路径原样登记（结尾为 /试卷 /考试 /试卷记录 /作答记录 之一）；工作区文件写 `@workspace/文件.ext`（该节点工作区）或 `@files/文件.ext`（目标文件区），必须带扩展名；外部文件写完整绝对路径。sources 每项必须有 title 与 http(s) URL（没有外部来源就传 []，不许编）。路径定位不到时界面会把该行降级成不可点的纯文本。messageId 可引用 role 发来的任务消息；extra={title?,text,format?} 放原始数据 / 长日志。接收方固定为创建这个 work 的 role。', `await api.host.send({ text: "调研完成：结论写在 @workspace/brief.md。", delivery: { files: [{ path: "@workspace/brief.md", action: "created" }], sources: [{ title: "官方文档", url: "https://example.com/spec" }] }, extra: { title: "原始来源", text: rawNotes } })`, { trap: 'delivery 只允许 files / sources 对象数组，不要写成字符串或 Markdown；节点类必须带 nodeId，path 不要自拼类型后缀；没有外部来源传 sources: []，别编 URL；定位不到的 path 会退化为纯文本。回执里的 thisCall 是本次 diff，cumulative（以及兼容字段 files / sources）是 work 会话累计值；每条消息只挂本次 diff，不会把历史文件重报成新增。' }),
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
      throw new Error('[apiRegistry] 重复登记 api：' + api.full)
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
  const lines = ['execute 沙箱 api 集（先查组，再查单条 api）：', '']
  for (const group of API_GROUPS) {
    if (visible && group.key !== 'core' && !visible.has(group.key)) continue
    lines.push(
      group.key === 'core'
        ? '- 顶层函数 — ' + group.label + '：' + group.intro
        : '- api.' + group.key + ' — ' + group.label + '：' + group.intro,
    )
  }
  if (visible) {
    const hidden = API_GROUPS.filter((group) => group.key !== 'core' && !visible.has(group.key)).map((group) => group.key)
    if (hidden.length) {
      lines.push('', '本层未开放：' + hidden.map((key) => 'api.' + key).join('、') + '（不在本层能力面 / 门面上，调不到；不要照注册表猜）')
    }
  }
  lines.push(
    '',
    '用法：',
    '    await api.<组>.__help()        // 这一组有哪些 api、签名与一句话用法',
    '    await api.<组>.<api>.__help()  // 这一条 api 的参数、返回、完整用法与示例',
    '    await api.__help()             // 这份总览',
    '',
    '纪律：不要凭记忆猜 api 名或参数；先 __help 再写。应用数据用对应组，files.* 只用于工作区/静态资源/外部文件。',
  )
  return lines.join('\n')
}

/** Body of `api.<group>.__help()` */
export function renderGroupHelp(key: string): string {
  const group = API_GROUPS.find((x) => x.key === key)
  if (!group) return '没有 api.' + key + ' 这一组。先 await api.__help() 看有哪些组。'
  const items = group.apis
  if (!items.length) return 'api.' + key + ' 这一组在当前版本没有可用的 api。'
  const title = key === 'core' ? '顶层函数（api.<name>）' : 'api.' + key + ' — ' + group.label
  const lines = [title, '', group.usage, '', '可用 api：']
  for (const api of items) {
    lines.push('- ' + apiDisplaySignature(api) + ' — ' + api.summary)
  }
  if (group.example) {
    lines.push('', '组示例：', group.example)
  }
  lines.push(
    '',
    key === 'core'
      ? '单条用法：await api.<name>.__help()'
      : '单条用法：await api.' + key + '.<api>.__help()',
  )
  return lines.join('\n')
}

/** Body of `api.<group>.<api>.__help()` */
export function renderApiHelp(full: string): string {
  const api = apiDocOf(full)
  if (!api) {
    const group = full.includes('.') ? full.slice(0, full.indexOf('.')) : ''
    return (
      '没有登记 api.' +
      full +
      '。' +
      (group ? '先 await api.' + group + '.__help() 看这一组有哪些 api。' : '先 await api.__help() 看有哪些组。')
    )
  }
  const lines = [api.full, '签名：' + apiDisplaySignature(api), '', '作用：' + api.summary, '', '用法：' + api.usage]
  if (api.params) lines.push('', '参数：' + api.params)
  if (api.returns) lines.push('', '返回：' + api.returns)
  lines.push('', '示例：', api.example)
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
        ? '- 顶层函数：' + group.intro
        : '- api.' + group.key + ' — ' + group.label + '：' + group.intro,
    )
    .join('\n')
}

/** Concise list for the settings page / sub-agent brief: group → entries */

/** Two-line compact header (shared by common prefix and dedicated areas after agent team division) */
export function renderCompactApiHeader(): string {
  return (
    '### 沙箱 API 速查（签名 + 一句话作用）\n' +
    '写代码前先扫一遍；完整参数、返回、示例与边界用 api.<组>.<api>.__help() 现查，不要凭印象猜。'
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
      lines.push('#### 顶层函数（api.<name>） — ' + group.label)
      if (group.usage.trim()) lines.push(group.usage.trim())
      for (const api of apis) {
        lines.push('- `' + api.signature + '` — ' + api.summary + (api.trap ? '。' + api.trap : ''))
      }
      lines.push('')
      continue
    }
    if (allow && !allow.has(group.key)) continue
    lines.push('#### ' + (group.key === 'core' ? '顶层函数（api.<name>）' : 'api.' + group.key) + ' — ' + group.label)
    if (group.usage.trim()) lines.push(group.usage.trim())
    for (const api of group.apis) {
      lines.push('- `' + api.signature + '` — ' + api.summary + (api.trap ? '。' + api.trap : ''))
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
    '\n\n**api 集总览索引**\n' +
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

