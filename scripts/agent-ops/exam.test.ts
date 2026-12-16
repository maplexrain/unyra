/**
 * Probe group: exam creation and taking, persistence functions and workflows, learner profile (section
 * 6's exam input from the original file, plus method+sdoc / wf / userInfo).
 *
 * These sections share one kind of setup: a fake sandbox runner plus host-side stub dependencies,
 * pinning the semantics that don't error out in the UI when wrong. Shared fixtures (ok / NOW /
 * childId / goalId / baseStore / harness / staticStore / fakeRunner) live in ./harness.
 */
import type { LearnStore } from '../../src/learn/types'
import type { Exam, ExamAttempt } from '../../src/learn/exam'
import { examDeleteBlock, examReadPayload, normalizeQuestions, parseQuestions, questionsMix } from '../../src/learn/exam'
import { replaceQuestionImages } from '../../src/learn/v4/view'
import { newAttempt } from '../../src/learn/examRecords'
import { normalizeLearnStore } from '../../src/learn/store/normalize'
import { createNodeInStore } from '../../src/learn/v4/storeOps'
import { getNodesByKind } from '../../src/learn/v4/selectors'
import { createAgentOps, makeExamTool } from '../../src/learn/agentOps'
import {
  compileBody,
  createExecuteTool,
  normalizeAskForm,
  normalizeBody,
  type ExamToolDeps,
} from '../../src/agent/tools'

import { upsertMethod } from '../../src/learn/methods'
import { normalizeProfile } from '../../src/user/profile'
import { emptyProfile, type UserProfile } from '../../src/user/types'
import { REAL_EXAM_QUESTIONS } from '../fixtures/exam-real-questions'
import {
  NOW,
  baseStore,
  childId,
  fakeRunner,
  goalId,
  harness,
  ok,
  staticStore,
} from './harness'

/* ---------- 6. Exam input (exam.create) and body compile checks ---------- */

/**
 * This section pins two faults from the same incident report.
 *
 * 1. exam.create replied 'invalid question format, please check and retry' to every input. The root
 *    cause was not a wrong validator: the question shape was never written where the model could see
 *    it. The prompt only had exam.create({ title, kind, level, questions }), and the sandbox has no
 *    JSON Schema-level validation, so the model guessed (it tried 55 times, 19 question-type names,
 *    8 option spellings); the validator compressed twenty-odd faults ('wrong question type', 'missing
 *    field', 'answer doesn't match options'...) into one sentence, leaving it no way to know what to
 *    change. fixtures/exam-real-questions.ts holds the original input from that time.
 * 2. The sandbox occasionally reported 'await is only valid in async functions'. The root cause was
 *    parenthesis counting: the model wrote a comment '// 1) switch node…' in the function body, and the
 *    ) in that comment was treated as a matching paren, so 'strip outer parens' gave up, and the
 *    async-adding step inserted async at the very front ('async ((api)=>{…})' reads as calling a
 *    function named async; the arrow itself stays non-async). Normalization failed wholesale, the raw
 *    source went to the sandbox, and the reported line number pointed at the sandbox's own wrapper —
 *    the model couldn't tell what to fix.
 */
export async function examTests() {
  /* 1) The real input must all be accepted */
  const real = parseQuestions(REAL_EXAM_QUESTIONS)
  ok(real.ok, '真实运行里那份入参现在能解析（旧实现一律回「题目格式不合法」）', real.ok ? '' : real.message)
  if (real.ok) {
    const qs = real.questions
    const first = REAL_EXAM_QUESTIONS[0] as { analysis: string }
    ok(qs.length === 10, '10 道题一道不少', qs.length)
    ok(qs[0].type === 'single' && qs[0].stem.startsWith('关于「中心化账本」'), '题干取自 question 字段（不是 stem）', qs[0].stem)
    ok(qs[0].options?.map((o) => o.id).join('') === 'ABCD', '字符串选项按 A/B/C/D 编出 id', qs[0].options)
    ok(qs[0].answer?.join() === 'B', 'answer:"B" 认成一个选项 id', qs[0].answer)
    ok(qs[0].rubric === first.analysis, 'analysis 并进 rubric（阅卷的模型要看它）', qs[0].rubric)
    ok(qs[1].answer?.join() === 'A,B,C,D', 'answer:"A,B,C,D" 拆成四个 id', qs[1].answer)
    ok(qs[2].type === 'truefalse' && qs[2].answer?.join() === 'false', 'type:judge + answer:"错误" → 对错题 false', [qs[2].type, qs[2].answer])
    ok(qs[2].options?.length === 2, '对错题的选项由系统补上两项', qs[2].options)
    ok(qs[9].type === 'short' && (qs[9].answer?.length ?? 0) > 0, '简答题的参考答案没被丢掉（readExam 要拿它给阅卷的模型）', qs[9].answer)
    ok(qs.every((q) => q.points >= 1 && q.stem.length > 0), '每题都有题干与分值')
    ok(
      questionsMix(qs) === '单选题 5 / 多选题 2 / 对错题 2 / 简答题 1',
      '出题回执里的题型分布把 judge 显示成对错题',
      questionsMix(qs),
    )
  }

  /* 2) Rejection must name 'which question, which field, what it should look like' — the core of that fault */
  const bad: Array<[string, unknown]> = [
    ['没给 questions', undefined],
    ['空数组', []],
    ['给了一段文本', '第一题：区块链是什么？'],
    ['题目不是对象', [null]],
    ['题型不认识', [{ type: 'essay_question', stem: 'x' }]],
    ['题型给了数字', [{ type: 1, stem: 'x' }]],
    ['没有题干', [{ type: 'single', options: ['a', 'b'], answer: 'A' }]],
    ['单选没给选项', [{ type: 'single', stem: 'x', answer: 'A' }]],
    ['选项只有一个', [{ type: 'single', stem: 'x', options: ['a'], answer: 'A' }]],
    ['没给答案', [{ type: 'single', stem: 'x', options: ['a', 'b'] }]],
    ['答案是数字', [{ type: 'single', stem: 'x', options: ['a', 'b'], answer: 0 }]],
    ['答案对不上选项', [{ type: 'single', stem: 'x', options: ['a', 'b'], answer: 'C' }]],
    ['单选给了两个答案', [{ type: 'single', stem: 'x', options: ['a', 'b'], answer: ['A', 'B'] }]],
    ['答案对错题写错', [{ type: 'truefalse', stem: 'x', answer: '嗯' }]],
  ]
  const messages: string[] = []
  for (const [label, input] of bad) {
    const r = parseQuestions(input)
    ok(!r.ok, label + '：应当被驳回', r)
    if (!r.ok) messages.push(r.message)
    ok(normalizeQuestions(input) === null, label + '：旧签名仍返回 null（老调用方不受影响）')
  }
  const heads = messages.map((m) => m)
  ok(new Set(heads).size >= 11, '十四种毛病给出的是不同的话，不是同一句兜底', heads)
  ok(messages.every((m) => m.includes('Correct form:')), '每条驳回都附上规范写法', messages[0])
  ok(messages.every((m) => !m.includes('请检查后重试')), '不再有「请检查后重试」这种没有信息量的兜底')
  ok(
    messages.filter((m) => m.startsWith('Question 1:')).length >= 8,
    '题目级的错误都指明是第几题',
    messages.filter((m) => !m.startsWith('Question 1:')),
  )

  /* 3) All uniquely spelled intents are accepted (no forcing the model to rewrite) */
  const t1 = parseQuestions([{ type: '单选题', question: 'x', options: ['A. 甲', 'B. 乙'], answer: '甲' }])
  ok(
    t1.ok && t1.questions[0].type === 'single' && t1.questions[0].answer?.join() === 'A' && t1.questions[0].options?.[0].text === '甲',
    '中文题型 + "A. " 前缀 + 答案写选项原文',
    t1,
  )
  const t2 = parseQuestions([{ type: 'tf', stem: 'x', answer: true }])
  ok(t2.ok && t2.questions[0].type === 'truefalse' && t2.questions[0].answer?.join() === 'true', 'type:tf + answer:true', t2)
  const t3 = parseQuestions([{ stem: 'x', options: [{ label: 'A', text: '甲' }, { label: 'B', text: '乙' }], answer: '甲' }])
  ok(t3.ok && t3.questions[0].type === 'single' && t3.questions[0].options?.[0].id === 'A', '省略 type → 按字段推断为单选', t3)
  const t4 = parseQuestions([{ type: 'choice', stem: 'x', options: [{ text: '甲', correct: true }, { text: '乙', correct: false }] }])
  ok(t4.ok && t4.questions[0].answer?.join() === 'A', '选项上标了 correct:true 时答案从标记里取', t4)
  const t5 = parseQuestions(JSON.stringify([{ type: 'fill', stem: 'x', answer: '1,5' }]))
  ok(t5.ok && t5.questions[0].answer?.join() === '1,5', 'questions 是 JSON 文本也认；填空答案不按逗号拆', t5)
  const t6 = parseQuestions({ questions: [{ type: 'short', stem: 'x' }] })
  ok(t6.ok && t6.questions.length === 1, '{questions:[…]} 包一层也认', t6)
  const t7 = parseQuestions({ type: 'short', stem: 'x' })
  ok(t7.ok && t7.questions.length === 1, '整个 questions 就是一道题也认', t7)
  const t8 = parseQuestions([{ type: 'multiple', stem: 'x', options: [{ key: 'A', value: '甲' }, { key: 'B', value: '乙' }], answer: ['A', 'B'] }])
  ok(t8.ok && t8.questions[0].options?.[1].text === '乙', '{key,value} 选项', t8)
  const t9 = parseQuestions([{ type: 'multiple', stem: 'x', options: ['甲', '乙', '丙'], answer: 'A、B' }])
  ok(t9.ok && t9.questions[0].answer?.join() === 'A,B', '多选答案用顿号连写也认', t9)

  /* 3.5) Questions with images: image is full SVG source, sanitized before storage (script / event attributes / foreignObject stripped) */
  const fig = parseQuestions([
    {
      type: 'single',
      stem: '下图函数 $f(x)=x^2-2$ 的零点个数是？',
      image:
        '```svg\n<svg viewBox="0 0 200 120" onload="alert(1)"><script>alert(2)</script>' +
        '<circle cx="60" cy="60" r="40" fill="none" stroke="black"/><foreignObject><body>x</body></foreignObject></svg>\n```',
      options: ['1 个', '2 个'],
      answer: 'A',
    },
  ])
  ok(fig.ok, '带 SVG 配图的题能解析（image 认围栏包裹）', fig.ok ? '' : fig.message)
  if (fig.ok) {
    const img = fig.questions[0].image ?? ''
    ok(img.startsWith('<svg'), '只保留 svg 根（外面的围栏与说明不要）', img.slice(0, 40))
    ok(!img.includes('<script') && !img.includes('onload'), 'script 与事件属性被剥掉', img)
    ok(!img.includes('foreignObject'), 'foreignObject 整棵剪掉', img)
    ok(img.includes('<circle'), '图形本体保留', img)
  }
  const badFig = parseQuestions([{ type: 'single', stem: 'x', image: '<div>不是 svg</div>', options: ['a', 'b'], answer: 'A' }])
  ok(!badFig.ok, 'image 里没有 <svg> 要驳回并指路', badFig.ok ? '' : badFig.message)

  /* 3.6) Image self-check fix write-back (V4 view's replaceQuestionImages): only the specified question in the specified paper */
  const examWithQuestion = (qid: string) => ({
    id: 'ex-fix', nodeId: childId, goalId, title: 't', kind: 'quiz', level: 'easy', minutes: 0,
    questions: [{ id: qid, type: 'single', stem: 's', points: 1 }], createdAt: 0, attempts: [],
  })
  const withExam = (base: LearnStore, exam: Exam): LearnStore => ({
    ...base,
    nodes: {
      ...base.nodes,
      'ex-fix': {
        id: 'ex-fix', goalId, kind: 'exam', title: 't', createdAt: 0, updatedAt: 0,
        data: { examKind: 'quiz', level: 'easy', minutes: 0, questions: exam.questions, attempts: [] },
      },
    },
    edges: [...base.edges, { from: childId, to: 'ex-fix', createdAt: 0 }],
  })
  const fixed = replaceQuestionImages(withExam(baseStore(), examWithQuestion('q1')), 'ex-fix', { q1: '<svg viewBox="0 0 1 1"></svg>' })
  const fixedExam = getNodesByKind(fixed, 'exam').find((e) => e.id === 'ex-fix')
  ok(fixedExam?.data.questions[0]?.image !== undefined, 'replaceQuestionImages 把修复写回对应题目', fixedExam?.data.questions[0])
  const noExam = baseStore()
  const missing = replaceQuestionImages(noExam, 'ex-missing', { q1: '<svg/>' })
  ok(missing === noExam, '找不到试卷时原样返回', getNodesByKind(missing, 'exam').length)
  /* 4) Tool layer: pass the array straight to exam.create; it must not be silently turned into 'no questions' by asRecord */
  const captured: Array<Record<string, unknown>> = []
  const stub = createExecuteTool({
    nodeId: () => childId,
    resolveNode: (path) => ({ ok: true, ref: { id: childId, title: '极限', label: path || '极限' } }),
    resolveDoc: (path) => ({ ok: true, ref: { id: childId, title: '极限', label: path || '极限', kind: 'teaching', docLabel: '极限' } }),
    docOps: {
      read: () => '',
      write: () => ({ ok: true, content: 'ok' }),
    },
    nodes: { service: () => null },
    tmp: () => ({ nodeId: childId, entries: {}, onChange: () => {} }),
    exam: {
      read: (attemptId?: string) => ({ ok: true, content: '（卷子' + (attemptId ? ':' + attemptId : '') + '）' }),
      grade: () => ({ ok: true, content: '已记录' }),
      explain: () => ({ ok: true, content: '已讲解' }),
      remove: (payload) => ({ ok: true, content: '已删除' + (typeof payload.id === 'string' ? payload.id : '最新那份') }),
    },
    runSandbox: fakeRunner,
  })
  void captured
  const bare = await stub.run(
    { description: '看卷', body: '((api)=>{ return await api.exam.read() })' },
    { nodeId: childId, goalId },
  )
  ok(bare.ok, '读卷这一路真的走通了', bare.content.slice(0, 160))

  /* 4b) Reads are always reads: no paper is itself an answer, it must not go into the 'had no effect' list */
  const readOk = await stub.run(
    { description: '看卷', body: '((api)=>{ return await api.exam.read() })' },
    { nodeId: childId, goalId },
  )
  ok(readOk.ok && !readOk.content.includes('did not take effect'), 'exam.read 拿到内容时不算失败', readOk.content.slice(0, 160))

  /* 4c) Write failure: papers migrated to files, node.create must reject and give actionable migration
       guidance. Uses the real ops harness (the stub node channel is closed and can't take create). */
  const h = harness(baseStore(), childId)
  const badCreate = await h.run(
    "((api)=>{ return await api.node.create({ kind: 'exam', title: '坏卷', parentId: '" + childId + "', data: { questions: [] } }) })",
  )
  ok(!badCreate.ok, '写操作没落地时工具级失败（界面上是红的）', badCreate.ok)
  ok(badCreate.content.startsWith('⛔'), '清单顶在结果最前面，不用模型去 result 里翻', badCreate.content.slice(0, 60))
  ok(badCreate.content.includes('node.create'), '清单里点名是哪个 api', badCreate.content.slice(0, 160))
  ok(
    badCreate.content.includes('api.exam.create') && badCreate.content.includes('.exam.xml'),
    '清单里带上「为什么」，并直接给出 exam.create 的正确写法',
    badCreate.content.slice(0, 240),
  )
  ok(badCreate.content.includes('do not use try/catch'), '明说写失败不抛异常：别拿 try/catch 判断成败', badCreate.content.slice(0, 400))
  // The rejected paper never enters the store (no half-paper left behind)
  ok(!JSON.stringify(getNodesByKind(h.store(), 'exam')).includes('坏卷'), '被驳回的那一份根本没有进到宿主（不会留下半份卷子）')

  /* 4d) exam.delete: invalidation goes through the host; the can-delete criterion lives in examDeleteBlock */
  const del = await stub.run({ description: '删除', body: '((api)=>{ return await api.exam.delete() })' }, { nodeId: childId, goalId })
  ok(del.ok && del.content.includes('已删除'), 'exam.delete 走到宿主', del.content.slice(0, 160))
  const delId = await stub.run({ description: '删除', body: '((api)=>{ return await api.exam.delete({ id: "e9" }) })' }, { nodeId: childId, goalId })
  ok(delId.ok && delId.content.includes('e9'), 'exam.delete 能指名 id', delId.content.slice(0, 160))
  const explainCall = await stub.run(
    { description: '讲解', body: '((api)=>{ return await api.exam.explain({ content: "错在把无穷小当成 0" }) })' },
    { nodeId: childId, goalId },
  )
  ok(explainCall.ok && explainCall.content.includes('已讲解'), 'exam.explain 走到宿主', explainCall.content.slice(0, 160))

  /*
   * 4e) What a paper can be deleted by the **Agent** on — the criterion is 'never taken once'.
   *
   * A taken paper is no longer a set of questions but a learning record (answers, input order,
   * per-question time, screen switches, grading, wrong-question explanations); whether to wipe it goes
   * to the user in the paper list (with warning and second confirmation). This criterion was extracted
   * as a pure function precisely so it can be pinned one by one here: it embodies the 'don't delete the
   * user's stuff' rule, and a prompt reminder to the model isn't enough.
   */
  const draft: Exam = {
    id: 'e1', nodeId: childId, goalId, title: '临时卷', kind: 'quiz', level: 'easy', minutes: 0,
    questions: [{ id: 'q1', type: 'truefalse', stem: 'x', points: 1, answer: ['true'] }],
    createdAt: NOW, attempts: [],
  }
  ok(examDeleteBlock(draft) === null, '一次都没考过的卷子可以删（出错了的废稿也一样）', examDeleteBlock(draft))
  const ongoingAttempt: ExamAttempt = {
    ...newAttempt('a1', NOW, false),
  }
  ok(
    examDeleteBlock({ ...draft, attempts: [ongoingAttempt] })?.includes('in progress') === true,
    '正在考的那一份删不掉',
    examDeleteBlock({ ...draft, attempts: [ongoingAttempt] }),
  )
  const doneAttempt: ExamAttempt = { ...ongoingAttempt, status: 'graded', answers: [{ questionId: 'q1', value: ['true'] }] }
  const blocked = examDeleteBlock({ ...draft, attempts: [doneAttempt] })
  ok(
    !!blocked && blocked.includes('1 attempt record') && blocked.includes('confirmation'),
    '考过的卷子 Agent 删不掉：让它去用户那边删（那里列清连带后果）',
    blocked,
  )

  /*
   * 4f) exam.read payload: what each of the six states says
   * (none / unattempted / ongoing / submitted / graded / abandoned).
   * The 'none at all' branch is the one originally misjudged as a call failure — it must be a proper
   * answer.
   */
  const nonePayload = JSON.parse(examReadPayload({ exams: [], childNodes: [] }))
  ok(
    nonePayload.status === 'none' && String(nonePayload.note).includes('node.create') && String(nonePayload.note).includes('node.create'),
    '一份卷子都没有时：说清「还没有卷」，并指出出题走节点通道（create 拿 uuid → editContent 出卷）',
    nonePayload,
  )
  const freshPayload = JSON.parse(
    examReadPayload({ exams: [draft], childNodes: [{ title: '子节点', description: '描述' }] }),
  )
  ok(
    freshPayload.status === 'unattempted' && String(freshPayload.note).includes('Do not start the exam for the learner'),
    '出好了还没考：明确说「别替他开考」',
    freshPayload.note,
  )
  ok(
    freshPayload.paper.minutes === 0 && freshPayload.paper.kind === 'quiz' && freshPayload.paper.totalPoints === 1,
    'paper 里带上类型 / 难度 / 时限 / 满分',
    freshPayload.paper,
  )
  ok(
    freshPayload.totalPapers === 1 && freshPayload.childNodes.length === 1 && freshPayload.questions.length === 1,
    '负载里带上试卷总数、下级知识与题目全文',
    [freshPayload.totalPapers, freshPayload.childNodes.length, freshPayload.questions.length],
  )
  ok(freshPayload.questions[0].userAnswer === undefined, '还没考过就不给作答（那是空的，不是「答了空」）')
  ok(freshPayload.gradingNote === undefined, '还没交卷就不给「逐题讲解」那套要求')

  // Large papers paginate by default: 50 questions no longer flood the context at once; the page tail gives the next page's offset
  const manyExam: Exam = {
    ...draft,
    questions: Array.from({ length: 35 }, (_, i) => ({ ...draft.questions[0], id: 'q' + (i + 1), stem: '第 ' + (i + 1) + ' 题' })),
  }
  const page1 = JSON.parse(examReadPayload({ exams: [manyExam], childNodes: [] }))
  ok(
    page1.questions.length === 30 && page1.questionPage.nextOffset === 30 && page1.questionPage.total === 35,
    '35 题默认只回 30 题，并给出 nextOffset=30',
    page1.questionPage,
  )
  const page2 = JSON.parse(examReadPayload({ exams: [manyExam], childNodes: [], offset: 30 }))
  ok(
    page2.questions.length === 5 && page2.questions[0].index === 31 && page2.questionPage.nextOffset === null,
    '第二页从第 31 题开始、回完 5 题后 nextOffset 为 null',
    page2.questionPage,
  )

  const running: ExamAttempt = {
    ...newAttempt('a1', NOW, true),
    answers: [{ questionId: 'q1', value: ['true'] }],
    inputs: [{ questionId: 'q1', value: ['true'], at: NOW + 30_000 }],
  }
  const runningPayload = JSON.parse(
    examReadPayload({ exams: [{ ...draft, attempts: [running] }], childNodes: [], now: NOW + 60_000 }),
  )
  ok(
    runningPayload.status === 'ongoing' && String(runningPayload.note).includes('in progress'),
    '正在考：明说别判分、别讲解，等交卷',
    runningPayload.note,
  )
  ok(
    runningPayload.attempt.forceSubmit === true && runningPayload.attempt.answered === 1 && runningPayload.attempt.durationMs === 60_000,
    'attempt 给出这一次考试的梗概（含「到点强制交卷」与用时）',
    runningPayload.attempt,
  )

  const submitted: ExamAttempt = {
    ...running,
    status: 'submitted',
    endedAt: NOW + 90_000,
    // Final answer shares a source with the transcript (in a real run recordInput keeps both together; hand-written here must match too)
    answers: [{ questionId: 'q1', value: ['false'] }],
    // 30s timeout, one 12s screen-out, the last entry answered after the timeout
    overtimeMs: 30_000,
    blurs: [{ start: NOW + 10_000, ms: 12_000 }],
    inputs: [
      { questionId: 'q1', value: ['true'], at: NOW + 20_000 },
      { questionId: 'q1', value: ['false'], at: NOW + 90_000, overtime: true },
    ],
  }
  const submittedPayload = JSON.parse(
    examReadPayload({ exams: [{ ...draft, attempts: [submitted] }], childNodes: [], now: NOW + 120_000 }),
  )
  ok(
    submittedPayload.status === 'submitted' &&
      String(submittedPayload.gradingNote).includes('exam.explain') &&
      String(submittedPayload.gradingNote).includes('history'),
    '待判分：把两步活说清楚——先判分，再看历史写讲解',
    submittedPayload.gradingNote,
  )
  ok(
    submittedPayload.questions[0].userAnswer.value[0] === 'false' && submittedPayload.questions[0].answeredAfterTimeUp === true,
    '带上学习者的作答，并标出这一题是超时之后答的',
    submittedPayload.questions[0],
  )
  ok(
    submittedPayload.attempt.overtimeMs === 30_000 &&
      submittedPayload.attempt.blurCount === 1 &&
      submittedPayload.attempt.overtimeInputs === 1,
    '超时、切屏、超时作答的笔数都进负载（导师据此判断「是犹豫还是不会」）',
    submittedPayload.attempt,
  )

  const gradedAttempt: ExamAttempt = {
    ...submitted,
    status: 'graded',
    results: [
      { questionId: 'q1', correct: false, score: 0, maxScore: 1, comment: '无穷小不是 0', by: 'system' },
    ],
    summary: '概念清楚，但把无穷小当成 0 了。',
    passed: false,
    explanation: '第 1 题错在把「趋于 0」当成「等于 0」。',
  }
  const gradedPayload = JSON.parse(
    examReadPayload({
      exams: [{ ...draft, id: 'e1', attempts: [gradedAttempt] }],
      childNodes: [],
    }),
  )
  ok(
    gradedPayload.status === 'graded' && gradedPayload.passed === false && gradedPayload.score === '0/1',
    '已判分：说清判过了，并把分数与结论带上（不再要求判分）',
    { status: gradedPayload.status, score: gradedPayload.score, passed: gradedPayload.passed },
  )
  ok(String(gradedPayload.note).includes('mistake explanation'), '已判分且已经写过讲解时，说明这一场收尾了', gradedPayload.note)
  ok(gradedPayload.gradingNote === undefined, '已判分的卷子不再要求判分')
  ok(
    gradedPayload.history[0].status === 'graded' &&
      gradedPayload.history[0].score === '0/1' &&
      Array.isArray(gradedPayload.history[0].weak) &&
      gradedPayload.history[0].weak[0].includes('x'),
    'history 里带上「那次考错的题」——讲解要找的薄弱项就在这里',
    gradedPayload.history[0],
  )

  const abandonedPayload = JSON.parse(
    examReadPayload({
      exams: [{ ...draft, attempts: [{ ...submitted, status: 'abandoned', endedAt: NOW + 40_000 }] }],
      childNodes: [],
    }),
  )
  ok(
    abandonedPayload.status === 'abandoned' && String(abandonedPayload.note).includes('abandoned'),
    '放弃的那一次：记 0 分、不判分也不讲解，并说明这是用户的选择',
    abandonedPayload.note,
  )
  ok(abandonedPayload.score === '0/1', '放弃就是 0 分', abandonedPayload.score)

  /*
   * 4g) Stage translation layer (makeExamTool): **reads always succeed, writes check the stage**.
   * This layer used to be inline in useAgent, unreachable by the Node probe — and the incident where
   * 'check whether a paper exists' was misjudged as a call failure happened right there. It was
   * extracted so it can be pinned one by one like this.
   */
  const seen: string[] = []
  const examDeps = (stage: 'idle' | 'grading'): ExamToolDeps => ({
    stage: () => stage,
    createExam: () => { seen.push('create'); return { ok: true, message: '建好了' } },
    readExam: (attemptId?: string) => { seen.push('read:' + (attemptId ?? '-')); return '（卷子）' },
    gradeExam: () => { seen.push('grade'); return { ok: true, message: '判好了' } },
    explainExam: () => { seen.push('explain'); return { ok: true, message: '讲解写好了' } },
    deleteExam: () => { seen.push('delete'); return { ok: true, message: '删好了' } },
  })
  const idle = makeExamTool(examDeps('idle'))
  const idleRead = idle.read()
  ok(idleRead.ok === true && idleRead.content === '（卷子）', '没人交卷时也能读卷（读不看阶段）', idleRead)
  ok(idle.create({ kind: 'quiz', questions: [] }).ok, '闲置阶段能出题')
  ok(idle.remove({}).ok, '闲置阶段能删没考过的卷子')
  const idleExplain = idle.explain({ content: 'x' })
  ok(
    idleExplain.ok === false && String(idleExplain.content).includes('exam.read'),
    '没有等着讲解的考试时，讲解被拒并指出先读卷看清楚',
    idleExplain,
  )
  const grading = makeExamTool(examDeps('grading'))
  ok(grading.read('a9').ok === true && seen.includes('read:a9'), '读卷可以指名某一次考试', seen)
  const gradingCreate = grading.create({ questions: [] })
  ok(
    gradingCreate.ok === false && String(gradingCreate.content).includes('awaiting completion'),
    '有考试等着收尾时出题被拒，并说清为什么',
    gradingCreate,
  )
  ok(grading.grade({}).ok, '待判分阶段能判分')
  ok(grading.explain({ content: 'x' }).ok, '判完接着写讲解：两步同属那个阶段，不该被自己拦下来', seen)
  ok(grading.remove({}).ok === false, '有待收尾的考试时不让人删卷子（先做完）')
  ok(seen.includes('create'), '被放行的动作真的走到了宿主', seen)

  /* 5) Body compile checks: parentheses in comments don't fool the paren counter */
  const withComment =
    '((api)=>{\n' +
    '  // 1) 换节点再试一次（上级目标根）\n' +
    '  const x = await api.tmp.list()\n' +
    '  return x.items.length\n' +
    '})'
  const normalized = normalizeBody(withComment)
  ok(normalized.startsWith('async (api)'), '注释里的 ) 不再让「剥外层括号」放弃，async 插在函数头之前', normalized.slice(0, 30))
  const compiled = compileBody(withComment)
  ok(compiled.ok && compiled.body.startsWith('async (api)'), '带注释括号的 body 现在能编译', compiled.ok ? '' : compiled.content)
  const arrowInComment = '((api)=>{\n  // 值 => 显示\n  return 1\n})'
  ok(normalizeBody(arrowInComment).startsWith('async (api)'), '注释里的 => 不再被当成函数头')
  ok(compileBody('((api)=>{ return 1 })();').ok, '结尾的分号与自调用括号被摘掉')
  ok(compileBody('((api)=>{ return 1 })(api)').ok, '(api) 自调用也摘掉——留着它沙箱会给模型函数传 undefined')
  ok(normalizeBody('async (api) => { return 1 }') === 'async (api) => { return 1 }', '已经写了 async 的原样不动')
  // Statement body fallback (2026-10-24): a bare statement sequence is no longer rejected by shape — wrapped in an anonymous async arrow, it still runs
  const stmt = compileBody('const x = 1; return x')
  ok(stmt.ok && stmt.body.startsWith('(async (api) => {'), '语句片段包一层匿名箭头照跑（return 由模型自己写）', stmt.ok ? stmt.body : 'no')
  ok(!compileBody('const r = (').ok, '真语法错照旧在宿主挡住')
  const inner = compileBody('((api)=>{ const f = () => { return await api.node.list() }; return f })')
  ok(!inner.ok && inner.content.includes('await') && inner.content.includes('non-async inner function'), '内层非 async 函数里的 await 被点出来（旧实现只在沙箱里报一句无指向的语法错）', inner.content)

  /* 6) End to end: the spelling that really triggered a syntax error must now run through */
  const run = await stub.run(
    { description: '换上级节点再试一次', body: withComment },
    { nodeId: childId, goalId },
  )
  ok(run.ok && !run.content.includes('await is only valid'), '带注释括号 + await 的编排真的跑起来了', run.content.slice(0, 160))
}

/**
 * Behavior of method.* and sdoc.* (list checks live in apiNameTests; semantics are pinned here):
 * - method: a function created by create can be executed by call (and the body actually gets the api),
 *   same-name overwrite, compile failure rejected outright, after delete call clearly reports 'no such
 *   function';
 * - sdoc: write creates, same-name overwrite, read fetches the raw source, delete removes it.
 * These are all 'no error, just the user clicking a button with no response' issues and must be pinned.
 */
export async function methodAndSdocTests() {
  const h = harness(baseStore(), childId)
  // First write a known document; the method function reads it to count periods — result is predictable (3 '。')
  const listReply = await h.run("((api)=>{ return await api.node.list() })")
  const seedUuid = JSON.parse(listReply.content.slice(0, listReply.content.indexOf('\nCalls this run'))).nodes.find((n) => n.title === '极限').id
  const seed = await h.run("((api)=>{ return await api.node.update(" + JSON.stringify(seedUuid) + ", { data: { teaching: '一。二。三。' } }) })")
  ok(seed.ok, '前置：教学文档写入已知内容', seed.content.slice(0, 120))

  const code = "((api, uuid) => { const v = await api.node.get(uuid); return (v.data.teaching.match(/。/g) ?? []).length })"
  const created = await h.run('((api)=>{ return await api.method.create({ name: "数句号", code: ' + JSON.stringify(code) + ' }) })')
  ok(created.ok && created.content.includes('数句号'), 'method.create 建一个函数（语法先过编译）', created.content.slice(0, 160))

  const called = await h.run('((api)=>{ return { n: await api.method.call("数句号", ' + JSON.stringify(seedUuid) + ') } })')
  ok(called.ok && called.content.includes('"n":3'), 'method.call 执行函数并注入了 api（数出 3 个句号）', called.content.slice(0, 160))

  const listed = await h.run('((api)=>{ return await api.method.list() })')
  ok(listed.ok && listed.content.includes('数句号'), 'method.list 列出函数名', listed.content.slice(0, 160))

  const bad = await h.run('((api)=>{ return await api.method.create({ name: "坏的", code: "((api) => { await api.doc" }) })')
  ok(!bad.ok && bad.content.includes('编译'), '编译不过的函数当场被拒', bad.content.slice(0, 160))

  const twice = await h.run('((api)=>{ return await api.method.create({ name: "数句号", code: "((api) => 42)" }) })')
  ok(twice.ok && twice.content.includes('Updated function'), '同名 create 是覆盖（更新函数）', twice.content.slice(0, 160))
  const after = await h.run('((api)=>{ return await api.method.call("数句号") })')
  ok(after.ok && after.content.includes('42'), '覆盖之后 call 到的是新版本', after.content.slice(0, 160))

  const gone = await h.run('((api)=>{ return await api.method.delete("数句号") })')
  ok(gone.ok, 'method.delete 删掉一个函数', gone.content.slice(0, 120))
  const missing = await h.run('((api)=>{ return await api.method.call("数句号") })')
  ok(!missing.ok && missing.content.includes('No function named'), '删掉之后 call 明确说没有这个函数', missing.content.slice(0, 160))

  // Super-doc / class migrated out of the node universe: node.create must give 'write file then create file node' migration guidance
  const sdocRejected = await h.run("((api)=>{ return await api.node.create({ kind: 'superdoc', title: '句号器', parentId: '" + childId + "', data: { html: '<p>空</p>' } }) })")
  ok(
    !sdocRejected.ok && sdocRejected.content.includes('.html + file nodes'),
    'node.create(superdoc) 明确引导改用 files 里的 .html + file 节点',
    sdocRejected.content.slice(0, 160),
  )

  /* Persistence round-trip: file nodes go into node meta, method goes into the target directory's method.json; both must still be there after restart */
  const roundTrip = await (async () => {
    let s = h.store()
    const w = createNodeInStore(s, {
      kind: 'file',
      goalId,
      parentId: childId,
      title: '往返件.superdoc.html',
      data: {
        fileKind: 'local',
        url: '@files/superdocs/往返件.superdoc.html',
        pathBound: true,
        viewer: 'superdoc',
      },
    })
    if (!w.ok) return null
    s = w.store
    const m = upsertMethod(s, goalId, { name: '往返函数', code: '((api) => 7)' }, Date.now())
    if (!m.ok) return null
    s = m.store
    return normalizeLearnStore(JSON.parse(JSON.stringify(s)))
  })()
  ok(
    !!roundTrip &&
      getNodesByKind(roundTrip, 'file').find((s) => s.title === '往返件.superdoc.html')?.data.url ===
        '@files/superdocs/往返件.superdoc.html',
    '超级文档文件节点随节点文件落盘并读回',
    getNodesByKind(roundTrip, 'file'),
  )
  ok(
    !!roundTrip && roundTrip.methods?.[goalId]?.[0]?.name === '往返函数',
    'method 随 method.json 落盘并读回',
    roundTrip?.methods?.[goalId],
  )
}

/**
 * wf.* behavior (list checks live in apiNameTests; semantics are pinned here):
 * - create registers (default target tier, tier:'global' lands globally), list sees all three tiers,
 *   same-name overwrite, after delete clearly reports 'absent', built-ins can't be deleted;
 * - persistence round-trip: target tier follows workflow.json, global follows state.json; both must
 *   read back after restart.
 * Like method.*, these are 'no UI error' issues — an agent-created workflow quietly lost, and the user
 * next trigger would be confused.
 */
/**
 * New workflow / task behavior probes.
 *
 * This guards two things invisible in the UI: role can only read workflow definitions, not create /
 * trigger in the sandbox; the work's task adds/removes/edits by index, and submit must be rejected
 * unless all are completed, unless force is used.
 */
export async function workflowTests() {
  const h = harness(baseStore(), childId)

  const listed = await h.run('((api)=>{ return await api.workflow.list() })')
  ok(listed.ok && listed.content.includes('probe-flow') && listed.content.includes('todoList'), 'workflow.list 回本 agent 注册表', listed.content.slice(0, 200))
  const got = await h.run('((api)=>{ return await api.workflow.get("probe-flow") })')
  ok(got.ok && got.content.includes('docId') && got.content.includes('{{docId}}'), 'workflow.get 回参数与 todo 模板', got.content.slice(0, 200))
  const missing = await h.run('((api)=>{ return await api.workflow.get("missing") })')
  ok(!missing.ok && missing.content.includes('No registered workflow'), 'workflow.get 对未注册 id 明确报错', missing.content.slice(0, 160))

  const created = await h.run('((api)=>{ return await api.task.create({ title: "探针任务", todos: ["第一步", "第二步"] }) })')
  ok(created.ok && created.content.includes('探针任务') && created.content.includes('第一步'), 'task.create 建 task 与 todo', created.content.slice(0, 200))
  const added = await h.run('((api)=>{ return await api.task.add({ title: "第三步" }) })')
  ok(added.ok && added.content.includes('第三步'), 'task.add 追加 todo', added.content.slice(0, 160))
  const deleted = await h.run('((api)=>{ return await api.task.delete(0) })')
  ok(deleted.ok && deleted.content.includes('第二步') && !deleted.content.includes('第一步'), 'task.delete 删除并重排 index', deleted.content.slice(0, 160))
  const updated = await h.run('((api)=>{ return await api.task.update({ index: 0, flag: true, comment: "已核对" }) })')
  ok(updated.ok && updated.content.includes('已核对'), 'task.update 标记完成并写 comment', updated.content.slice(0, 160))
  const refused = await h.run('((api)=>{ return await api.task.submit() })')
  ok(!refused.ok && refused.content.includes('not complete'), '未全部完成时 task.submit 被拒', refused.content.slice(0, 200))
  const forced = await h.run('((api)=>{ return await api.task.submit({ force: true }) })')
  ok(forced.ok && forced.content.includes('submitted') && forced.content.includes('forced'), 'task.submit({force:true}) 强制提交', forced.content.slice(0, 200))
  const relisted = await h.run('((api)=>{ return await api.task.list() })')
  ok(relisted.ok && relisted.content.includes('submitted'), 'task.list 看到提交后的 task', relisted.content.slice(0, 160))
}

/**
 * Behavior of the learner profile (userInfo.*).
 *
 * This section guards three things **invisible in the UI**:
 * 1. The avatar never leaves — it is a data URL, leaking once means hundreds of thousands of context
 *    characters, and the model shouldn't see it either;
 * 2. update is incremental: writing education must not wipe nickname (the classic 'full rewrite'
 *    incident);
 * 3. Values that can't be written must be explained, and **a single invalid field must not drop the
 *    whole request** — only seeing skipped does the tutor know to rephrase; otherwise it assumes the
 *    profile is already filled in.
 */
export async function userInfoTests() {
  let profile: UserProfile = {
    ...emptyProfile(),
    nickname: '本机用户',
    avatar: 'data:image/png;base64,AAAABBBBCCCC',
    education: '',
  }
  const writes: Array<Partial<UserProfile>> = []
  const mk = (withUser: boolean) => {
    const ops = createAgentOps({
      getLatest: () => staticStore(),
      set: () => {},
      nodeId: () => childId,
      goalId: () => goalId,
      ...(withUser
        ? {
            userInfo: {
              read: () => profile,
              update: async (patch: Partial<UserProfile>) => {
                writes.push(patch)
                profile = { ...emptyProfile(), ...normalizeProfile({ ...profile, ...patch }) }
                return profile
              },
            },
          }
        : {}),
    })
    return createExecuteTool({ ...ops, runSandbox: fakeRunner })
  }
  const tool = mk(true)
  const run = (body: string) => tool.run({ description: '画像', body }, { nodeId: childId, goalId })

  // 1) get: the copy for the model excludes the avatar, and missing things are stated clearly
  const g = await run('((api)=>{ return await api.userInfo.get() })')
  ok(g.ok && g.content.includes('本机用户'), 'userInfo.get() 读得到画像', g.content.slice(0, 160))
  ok(!g.content.includes('data:image') && !g.content.includes('avatar'), '头像不出门（data URL 不进上下文）')
  ok(g.content.includes('"missing"') && g.content.includes('education'), 'get 里点出了还没填的字段')

  // 2) update: incremental + normalization
  const u1 = await run("((api)=>{ return await api.userInfo.update({ education: '本科', age: '35' }) })")
  ok(profile.education === '本科' && profile.age === 35, 'update 写进了两个字段（年龄折成数字）', { e: profile.education, a: profile.age })
  ok(profile.nickname === '本机用户', '没提到的字段原样保留（不是整份重写）')
  ok(u1.content.includes('本科') && !u1.content.includes('data:image'), 'update 的回执里也没有头像')

  // 3) Half right, half wrong: write what can be written, explain each rejected value
  const u2 = await run("((api)=>{ return await api.userInfo.update({ gender: '保密', skills: 'Python', 身高: 180 }) })")
  ok(u2.ok && profile.gender === 'undisclosed', "性别「保密」折成 undisclosed", profile.gender)
  ok(profile.skills === 'Python', '同一单里合法的字段照写不误')
  ok(u2.content.includes('身高') && u2.content.includes('Unrecognized field name'), '认不出的字段名单独回报（不是整单失败）', u2.content.slice(0, 200))

  // 4) Out of range and all wrong: failure only when nothing can be written, and writable fields are stated
  const u3 = await run('((api)=>{ return await api.userInfo.update({ age: 500 }) })')
  ok(!u3.ok && profile.age === 35, '越界年龄被拒，原值不动', profile.age)
  const u4 = await run('((api)=>{ return await api.userInfo.update({}) })')
  ok(!u4.ok && u4.content.includes('nickname'), '空补丁被拒，并列出可写字段', u4.content.slice(0, 200))
  ok(writes.length === 2, '被拒的那两次一个字节都没写盘', writes.length)

  // 5) Overlong text: truncation must be noted (the limit lives only in the storage layer; no constant copied here)
  const long = 'x'.repeat(500)
  const u5 = await run('((api)=>{ return await api.userInfo.update({ skills: "' + long + '" }) })')
  ok(u5.ok && profile.skills.length === 400, '超长文本按存储层的上限截断', profile.skills.length)
  ok(u5.content.includes('400'), '截断这件事在回执里说清楚了', u5.content.slice(0, 240))

  // 6) userInfo declared on a question: field names are validated up front. A wrong name must be rejected outright —
  //    silently ignoring it means 'the tutor thinks it asked, but the profile stays empty', and it asks again next round
  const good = normalizeAskForm({ questions: [{ type: 'short', prompt: '你的专业是什么？', userInfo: 'major' }] })
  ok(good.ok && good.form.questions[0]?.userInfo === 'major', 'ask 题目上的 userInfo 被保留下来')
  const plain = normalizeAskForm({ questions: [{ type: 'short', prompt: '随便聊聊' }] })
  ok(plain.ok && plain.form.questions[0]?.userInfo === undefined, '没标 userInfo 的题不带这个字段')
  const typo = normalizeAskForm({ questions: [{ type: 'short', prompt: '身高多少？', userInfo: '身高' }] })
  ok(!typo.ok && typo.content.includes('education'), 'userInfo 写了不存在的字段：当场拒绝并列出可写字段', typo.ok ? '' : typo.content.slice(0, 200))

  // 7) Without injection there is no such group — same rule as exam / tmp
  const bare = mk(false)
  const r = await bare.run({ description: '画像', body: '((api)=>{ return await api.userInfo.get() })' }, { nodeId: childId, goalId })
  ok(r.content.includes('No such api in the sandbox'), '没注入 userInfo 时它确实不存在', r.content.slice(0, 120))
}







