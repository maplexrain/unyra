/*
 * This file: exam tools injected to the Agent (api.exam.*) — create, read, delete, grade, error explanation.
 *
 * Tools are called mid-conversation, so the store is fetched fresh via getLatest() each time; no old
 * snapshot is held. Rules that must be hard-coded (e.g. a graded paper cannot be deleted by the Agent,
 * the time-limit floor) are enforced here, not left to the model's goodwill — each hard rule is
 * annotated with the real mishap it prevents.
 *
 * examNeedingWork is also used by the host to derive the 'pending work' badge, so it is exported separately.
 */

import type { LearnStore, TabRef } from '../../../learn/types'
import type { Exam, ExamAttempt } from '../../../learn/exam'
import {
  attemptScore,
  EXAM_KIND_LABEL,
  examDeleteBlock,
  examPhase,
  examReadPayload,
  examTotalPoints,
  normalizeKind,
  normalizeLevel,
  parseQuestions,
  questionsMix,
  resolveExamMinutes,
  validateOpenBookQuestions,
} from '../../../learn/exam'
import {
  applyExplanation,
  applyGradeResult,
  attachCroppedAnswerImage,
  updateHandwrittenImage,
  examsOfNode,
  findAttempt,
  latestExam,
  removeExam,
  shellExamOf,
  upsertExam,
} from '../../../learn/v4/examView'
import { nodeById, prereqIds } from '../../../learn/v4/view'
import { getNodeOfKind } from '../../../learn/v4/selectors'
import { attemptNodeId } from '../../../learn/v4/attemptNodes'
import { localPathOfFileNode } from '../../../learn/fileNodeCopy'
import type { GradePayload } from '../../../learn/v4/examOps'
import type { CreateExamPayload, ExamToolDeps } from '../../../agent/tools'
import type { MessageImage } from '../../../agent/types'
import { rememberImage } from '../../../learn/images'
import { t } from '../../../i18n'
import { figureSelfCheckNote, hasExamFigures, selfCheckExamFigures } from './examImageCheck'
import { native, type CropBoxInput } from '../../../lib/native'

/** Capabilities the host hands to the exam tools (see why openTabRef in LearnWorkspace is a ref, not a function) */
export interface ExamToolHost {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  /** Late-bound handle to open a tab: this deps bundle is built fresh on call, so the ref always holds the current one */
  openTabRef: { current: (ref: TabRef) => void }
  setCreating: (v: boolean) => void
}

/**
 * The grading target pinned for this round (examId / attemptId from workflow start params, passed
 * in via toolRig's wfParams).
 *
 * Why it exists: grading is a tens-of-seconds conversation; the learner may start another paper,
 * answer and submit midway — the 'latest pending grade' changes underfoot. Without pinning,
 * `api.exam.read()` returns the **new** paper and `api.exam.grade()` lands on the **new** attempt,
 * mismatching grading and explanation (the mishap of mis-graded questions). Once pinned, this round's
 * read / grade / explain / crop all recognize only this paper; other papers are handled by their own grading rounds.
 */
export interface PinnedExam {
  examId?: string
  attemptId?: string
}

/**
 * Workflow start params → pinned grading target. Params are Record<string, string | number> and
 * field types are not trusted; narrowed here. With neither examId nor attemptId (plain chat round),
 * do not pin and keep the original behavior.
 */
export function pinnedExamOf(wfParams?: Record<string, string | number>): PinnedExam | undefined {
  if (!wfParams) return undefined
  const examId = typeof wfParams.examId === 'string' && wfParams.examId ? wfParams.examId : undefined
  const attemptId = typeof wfParams.attemptId === 'string' && wfParams.attemptId ? wfParams.attemptId : undefined
  if (!examId && !attemptId) return undefined
  return { ...(examId ? { examId } : {}), ...(attemptId ? { attemptId } : {}) }
}

/**
 * Find the exam 'waiting to be finished' this time: **pending grade** first, then the attempt
 * **graded but still missing an explanation**.
 *
 * Grading and explanation are two steps of one workflow (see built-in workflow 'grading'); the
 * in-between state must be expressible: if the tutor graded halfway and stopped, or last round wrote
 * only the score, this should restart the same flow — 'graded but not explained' is not 'no work left'.
 */
export function examNeedingWork(s: LearnStore, nodeId: string): { exam: Exam; attempt: ExamAttempt } | null {
  const list = examsOfNode(s, nodeId)
  for (let i = list.length - 1; i >= 0; i--) {
    const exam = list[i]
    for (let j = exam.attempts.length - 1; j >= 0; j--) {
      const attempt = exam.attempts[j]
      if (attempt.status === 'submitted') return { exam, attempt }
      if (attempt.status === 'graded' && !attempt.explanation) return { exam, attempt }
    }
  }
  return null
}

/**
 * Build the exam tools injected to the Agent.
 * Tools are called mid-conversation, so the latest store is fetched via getLatest() each time.
 * pinned is this round's workflow-pinned grading target (the grading round triggered by submission carries examId / attemptId).
 */
export function makeExamDeps(host: ExamToolHost, nodeId: string, pinned?: PinnedExam): ExamToolDeps {
  const { getLatest, set, onToast, openTabRef, setCreating } = host

  /** The attempt in this paper that 'should be finished': pending grade first, then graded-but-missing-explanation, finally the latest attempt */
  const attemptOfExam = (exam: Exam): ExamAttempt | undefined => {
    for (let j = exam.attempts.length - 1; j >= 0; j--) {
      if (exam.attempts[j].status === 'submitted') return exam.attempts[j]
    }
    for (let j = exam.attempts.length - 1; j >= 0; j--) {
      const a = exam.attempts[j]
      if (a.status === 'graded' && !a.explanation) return a
    }
    return exam.attempts[exam.attempts.length - 1]
  }

  /**
   * The attempt to grade / explain: use attemptId if given; when **pinned, recognize only the pinned
   * paper** (return empty if not found, never drift to 'latest' — that is the root of mis-graded
   * questions); with neither, take the one waiting to be finished, falling back to the latest.
   */
  const pick = (s: LearnStore, attemptId?: string): { exam: Exam; attempt: ExamAttempt } | null => {
    if (attemptId) {
      const exam = examsOfNode(s, nodeId).find((e) => e.attempts.some((a) => a.id === attemptId))
      const attempt = exam ? findAttempt(s, exam.id, attemptId) : undefined
      return exam && attempt ? { exam, attempt } : null
    }
    if (pinned?.examId || pinned?.attemptId) {
      const list = examsOfNode(s, nodeId)
      const exam =
        (pinned.examId ? list.find((e) => e.id === pinned.examId) : undefined) ??
        (pinned.attemptId ? list.find((e) => e.attempts.some((a) => a.id === pinned.attemptId)) : undefined)
      if (!exam) return null
      const attempt = pinned.attemptId
        ? (exam.attempts.find((a) => a.id === pinned.attemptId) ?? attemptOfExam(exam))
        : attemptOfExam(exam)
      return attempt ? { exam, attempt } : null
    }
    const pending = examNeedingWork(s, nodeId)
    if (pending) return pending
    const last = latestExam(s, nodeId)
    const attempt = last?.attempts[last.attempts.length - 1]
    return last && attempt ? { exam: last, attempt } : null
  }

  return {
    // Has a pending grade or graded-but-missing-explanation → grading: creating a paper is blocked (finish this round first);
    // grading and explanation are allowed. A pinned round sees only the pinned attempt: grading if it still waits; once done, other papers' busy state is not this round's concern.
    stage: () => {
      const s = getLatest()
      if (pinned?.examId || pinned?.attemptId) return pick(s) ? 'grading' : 'idle'
      return examNeedingWork(s, nodeId) ? 'grading' : 'idle'
    },

    createExam: (payload: CreateExamPayload) => {
      // Pass the failure reason to the model verbatim: it can only fix from this sentence (the old
      // implementation always returned 'invalid question format'; in one real run the model guessed 55
      // times without cracking it, see parseQuestions in learn/exam)
      const parsed = parseQuestions(payload.questions)
      if (!parsed.ok) return { ok: false, message: parsed.message }
      const questions = parsed.questions
      const s = getLatest()
      const node = nodeById(s, nodeId)
      if (!node) return { ok: false, message: '节点不存在' }
      const kind = normalizeKind(payload.kind)
      const level = normalizeLevel(payload.level)
      if (kind === 'openbook') {
        const problems = validateOpenBookQuestions(questions)
        if (problems.length) {
          return {
            ok: false,
            message:
              '开卷考试格式不合格：' +
              problems.join('；') +
              '。开卷考试只能出填空题，每题一个 ____ 空位，答案必须是学习资料里连续出现的原文片段（至少 2 个字符，不带 Markdown / LaTeX 标记，也不能提前出现在题干里）。',
          }
        }
      }
      /*
       * Time limit: quizzes are untimed (0); others must not be below **question count × 2**.
       * The floor is enforced by resolveExamMinutes in learn/exam — it is only a floor; the Agent should
       * raise it by volume and difficulty. 'The Agent decides' must be backed by code, not just written in the prompt.
       */
      const mins = resolveExamMinutes(payload.minutes, kind, questions.length)
      if (!mins.ok) return { ok: false, message: mins.message }
      const title =
        typeof payload.title === 'string' && payload.title.trim()
          ? payload.title.trim()
          : `${node.title} · ${EXAM_KIND_LABEL[kind]}`
      /*
       * Shell absorption (entity-first model): the empty paper card dragged onto the canvas is a real
       * entity (a 0-question, 0-attempt shell); on creation its id and createdAt are reused so the card
       * becomes real in place — coordinates, edges and tab references stay untouched. Fully transparent
       * to the model: it just calls exam.create as usual; this host layer guarantees the shell is absorbed, not duplicated.
       */
      const shell = shellExamOf(s, nodeId)
      const exam: Exam = {
        id: shell?.id ?? crypto.randomUUID(),
        nodeId,
        goalId: node.goalId,
        title,
        kind,
        level,
        minutes: mins.minutes,
        questions,
        createdAt: shell?.createdAt ?? Date.now(),
        attempts: [],
      }
      /*
       * No longer move activeNodeId onto this node: paper creation may now come from a **separate
       * window** (the exam window pinned to a topic), and a paper from that window should not swap the
       * document the main window is viewing. Paper ownership is determined by exam.nodeId, separate from 'which node is being viewed now'.
       */
      set(upsertExam(s, exam))
      // After creating the paper, make it visible: close the goal creation page so it does not cover the panel
      setCreating(false)
      onToast(t('已生成「{0}」，共 {1} 题', title, questions.length))
      /*
       * Questions with figures: the host runs a background visual self-check (renders to a bitmap for
       * the model to inspect, broken figures are redrawn and fixed automatically). It runs after paper
       * creation, not inside exam.create — one sandbox execute lasts only 15s, two visual requests cannot
       * wait (see the note at the top of examImageCheck). Here we only light the fuse and note it in the receipt.
       */
      const figureNote = figureSelfCheckNote(questions)
      if (hasExamFigures(questions)) void selfCheckExamFigures({ getLatest, set, onToast }, exam.id, questions)
      // Include the question-type mix in the receipt: the model can confirm how its written types were recognized (writing 'judge' counts as a true/false question)
      const mix = questionsMix(questions)
      const limit = mins.minutes > 0 ? '时限 ' + mins.minutes + ' 分钟' : '不限时'
      return {
        ok: true,
        message:
          `已生成《${title}》，共 ${questions.length} 题（${mix}），${limit}，满分 ${examTotalPoints(exam)}。` +
          '学习者会在文档区右侧的试卷列表里点「考试」进考试窗口作答——你不要替他开考，' +
          '也不要在这里重复列出题目。' +
          (figureNote ? '\n' + figureNote : ''),
      }
    },

    /**
     * Read: **callable any time**, returns the latest paper for this topic and its state.
     *
     * Why not 'only the pending-grading paper': after creating questions, re-checking that they were
     * written right is the most natural next step; the old behavior answered 'no paper pending grading',
     * which was both off-topic and counted by the outer layer as a failed call. In one real run the
     * model had to chase another round just to confirm the paper was created. No paper is itself an
     * answer; always return normally (ok:true).
     */
    readExam: (query) => {
      const s = getLatest()
      const list = examsOfNode(s, nodeId)
      const childNodes = prereqIds(s, nodeId)
        .map((id) => nodeById(s, id))
        .filter((n): n is NonNullable<typeof n> => !!n)
        .map((n) => ({ title: n.title, description: n.description }))
      /*
       * A pinned round defaults to reading the pinned attempt: if the learner submits another paper
       * mid-grading, the model's attemptId-less exam.read() must see the paper it is grading (otherwise
       * reading the new paper and judging the old one against the new questions/answers is the other half of the mis-grading mishap).
       */
      const q = typeof query === 'string' ? { attemptId: query } : (query ?? {})
      const effective = q.attemptId ?? ((pinned?.examId || pinned?.attemptId) ? pick(s)?.attempt.id : undefined)
      // How the payload is assembled and what each state says lives in examReadPayload in learn/exam (pure function, tested)
      return examReadPayload({
        exams: list,
        childNodes,
        ...(effective ? { attemptId: effective } : {}),
        ...(typeof q.offset === 'number' ? { offset: q.offset } : {}),
        ...(typeof q.limit === 'number' ? { limit: q.limit } : {}),
      })
    },

    /**
     * Delete a paper. **The Agent cannot delete a graded one**:
     * it is a learning record (answers, input order, per-question dwell, screen switches, grading,
     * explanation); whether to cascade-delete is the user's call — they see 'what will be deleted
     * together' in the paper list and confirm twice. Ungraded empty papers (including failed drafts)
     * are cleaned up by the model as usual. The criterion lives in examDeleteBlock in learn/exam
     * (pure function, pinable by probes): 'do not delete the user's things' must be blocked in code, not left to goodwill.
     */
    deleteExam: (examId?: string) => {
      const s = getLatest()
      const list = examsOfNode(s, nodeId)
      if (!list.length) return { ok: false, message: '这个知识点没有试卷可删。' }
      const target = examId ? list.find((e) => e.id === examId) : list[list.length - 1]
      if (!target) {
        return {
          ok: false,
          message:
            '没有 id 为「' +
            examId +
            '」的试卷。现有的：' +
            list.map((e) => e.title + '（' + e.id + '，' + examPhase(e) + '）').join('；'),
        }
      }
      const blocked = examDeleteBlock(target)
      if (blocked) {
        return { ok: false, message: '《' + target.title + '》' + blocked + '。' }
      }
      set(removeExam(s, target.id))
      return {
        ok: true,
        message:
          '已删除《' + target.title + '》（' + target.questions.length + ' 题，还没考过）。现在可以重新出一份。',
      }
    },

    gradeExam: (payload: unknown) => {
      const s = getLatest()
      const p = payload as GradePayload & { attemptId?: unknown }
      const attemptId = typeof p.attemptId === 'string' ? p.attemptId : undefined
      const found = pick(s, attemptId)
      if (!found) return { ok: false, message: '这个知识点还没有可以判分的考试。' }
      const r = applyGradeResult(s, found.exam.id, found.attempt.id, p)
      if (!r.ok) return { ok: false, message: r.message }
      set(r.store)
      const passed = p.passed === true
      onToast(passed ? t('AI 判定已完全掌握，节点已标记为已掌握') : t('AI 已判分，接着写错题讲解'))
      const afterExam = examsOfNode(r.store, nodeId).find((e) => e.id === found.exam.id) ?? found.exam
      const afterAttempt = findAttempt(r.store, found.exam.id, found.attempt.id) ?? found.attempt
      const score = attemptScore(afterAttempt)
      // Name in the receipt which attemptId the next call should carry: one paper may have been attempted several times
      return {
        ok: true,
        message:
          r.message +
          '（这一次的 attemptId 是 ' + found.attempt.id + '，写错题讲解时带上它）' +
          '下一步：看 api.exam.read() 里的 history 找反复错的点，然后 api.exam.explain({ content, attemptId }) 写讲解。',
        result: {
          attemptId: found.attempt.id,
          examId: found.exam.id,
          passed,
          score,
          maxScore: examTotalPoints(afterExam),
          questionCount: afterExam.questions.length,
          gradedCount: Array.isArray(p.results) ? p.results.length : 0,
          needsExplanation: !afterAttempt.explanation,
        },
      }
    },

    /**
     * Write the error explanation: the second step after grading, landing on the same attempt.
     * The subtitle accepts a few field spellings (content / markdown / text), because the model never guesses field names one way.
     */
    /**
     * Rotate the whole handwritten sheet clockwise: if the photo is sideways or upside down, straighten it before cropping
     */
    rotateSheet: async (payload: unknown) => {
      const p = (payload && typeof payload === 'object' ? payload : {}) as {
        attemptId?: string
        sheetIndex?: number
        degrees?: number
      }
      const sheetIndex = typeof p.sheetIndex === 'number' ? Math.max(0, Math.floor(p.sheetIndex)) : 0
      const degrees = typeof p.degrees === 'number' ? p.degrees : 90

      const s = getLatest()
      const found = pick(s, p.attemptId)
      if (!found) {
        return { ok: false, message: '找不到对应的考试记录' }
      }

      const images = found.attempt.handwrittenImages ?? []
      if (!images.length || sheetIndex >= images.length) {
        return {
          ok: false,
          message: `未找到第 ${sheetIndex + 1} 张手写答卷（当前共有 ${images.length} 张）`,
        }
      }

      const src = images[sheetIndex]
      const bridge = native().examHost
      if (!bridge?.rotateSheet) {
        return { ok: false, message: '当前运行环境不支持图片旋转功能' }
      }

      const res = await bridge.rotateSheet({ imagePath: src, degrees })
      if (!res.ok || (!res.rotatedPath && !res.dataUrl)) {
        return { ok: false, message: '旋转答卷失败: ' + (res.error || '未知错误') }
      }

      const newSrc = res.rotatedPath || res.dataUrl!
      const nextStore = updateHandwrittenImage(
        getLatest(),
        found.exam.id,
        found.attempt.id,
        sheetIndex,
        newSrc,
      )
      set(nextStore)
      onToast(t('已顺时针旋转第 {0} 页答卷 {1}°', sheetIndex + 1, degrees))

      // Register in the MessageImage cache so it can be returned to the model as a visual attachment
      const imgId = 'rotated_sheet_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)
      const rel = `exam-crops/${imgId}.png`
      if (res.dataUrl) {
        const comma = res.dataUrl.indexOf(',')
        rememberImage(rel, {
          mime: 'image/png',
          data: res.dataUrl.slice(comma + 1),
          url: res.dataUrl,
        })
      }

      const messageImage: MessageImage = {
        id: imgId,
        rel,
        name: `rotated_sheet_${sheetIndex + 1}.png`,
        mime: 'image/png',
        bytes: res.dataUrl ? Math.round(res.dataUrl.length * 0.75) : 1024,
      }

      return {
        ok: true,
        message: `已成功将第 ${sheetIndex + 1} 张答卷顺时针旋转 ${degrees}° 并保存。转正后的答卷已附带在下方，请确认方向是否摆正。`,
        sheetIndex,
        degrees,
        images: [messageImage],
      }
    },

    /**
     * Crop-location preview: draw a red frame on the answer sheet and send it back to the model to inspect whether the crop range is precise
     */
    previewCrop: async (payload: unknown) => {
      const p = (payload && typeof payload === 'object' ? payload : {}) as {
        attemptId?: string
        questionId?: string
        sourceImage?: string | number
        box?: CropBoxInput
        rotate?: number
        sheetRotate?: number
      }
      if (!p.questionId) {
        return { ok: false, message: '必须指定题目 id (questionId)' }
      }
      if (!p.box) {
        return {
          ok: false,
          message: '必须指定拟裁切区域 box: [ymin, xmin, ymax, xmax]（0~1000 范围，如 [120, 50, 480, 950]）',
        }
      }

      const s = getLatest()
      const found = pick(s, p.attemptId)
      if (!found) {
        return { ok: false, message: '找不到对应的考试记录' }
      }

      let src: string | undefined
      if (typeof p.sourceImage === 'number') {
        src = found.attempt.handwrittenImages?.[p.sourceImage]
      } else if (typeof p.sourceImage === 'string') {
        src = p.sourceImage
      }
      if (!src) {
        const ans = found.attempt.answers.find((a) => a.questionId === p.questionId)
        src = ans?.rawImage || ans?.image || found.attempt.handwrittenImages?.[0]
      }
      if (!src) {
        return {
          ok: false,
          message: '未找到手写原图，请确认学习者已上传答题图片，或在 sourceImage 中指定图片路径',
        }
      }

      const bridge = native().examHost
      if (!bridge?.previewCrop) {
        return { ok: false, message: '当前运行环境不支持裁切预检功能' }
      }

      const res = await bridge.previewCrop({
        imagePath: src,
        box: p.box,
        rotate: p.rotate,
        sheetRotate: p.sheetRotate,
      })
      if (!res.ok || (!res.previewPath && !res.dataUrl)) {
        return { ok: false, message: '生成裁切预检图失败: ' + (res.error || '未知错误') }
      }

      // Register in the MessageImage cache and send it back to the model for visual inspection
      const imgId = 'preview_crop_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)
      const rel = `exam-crops/${imgId}.png`
      if (res.dataUrl) {
        const comma = res.dataUrl.indexOf(',')
        rememberImage(rel, {
          mime: 'image/png',
          data: res.dataUrl.slice(comma + 1),
          url: res.dataUrl,
        })
      }

      const messageImage: MessageImage = {
        id: imgId,
        rel,
        name: `preview_crop_${p.questionId}.png`,
        mime: 'image/png',
        bytes: res.dataUrl ? Math.round(res.dataUrl.length * 0.75) : 1024,
      }

      return {
        ok: true,
        message:
          `已为题目 ${p.questionId} 生成红框裁切预检图（当前 box: ${JSON.stringify(res.box ?? p.box)}）。\n` +
          '【视觉审查要点】：请仔细审查附带的红框预检图：\n' +
          '1. 该题目的解答是否被完整框在红框内部？\n' +
          '2. 上/下/左/右是否有手写公式、文字被红框截断？\n' +
          '3. 是否多截了上一题或下一题的无关内容？\n' +
          '👉 若存在截断或偏差，请调整 box 的 [ymin, xmin, ymax, xmax] 坐标并再次调用 previewCrop；\n' +
          '👉 若范围完美无误，请调用 api.exam.cropAnswer 正式裁切并贴在试卷上。',
        questionId: p.questionId,
        box: res.box,
        rect: res.rect,
        images: [messageImage],
      }
    },

    /**
     * Crop a handwritten answer: crop the corresponding answer region from the whole sheet or draft photo and attach it to the matching question
     */
    cropAnswer: async (payload: unknown) => {
      const p = (payload && typeof payload === 'object' ? payload : {}) as {
        attemptId?: string
        questionId?: string
        sourceImage?: string | number
        box?: CropBoxInput
        rotate?: number
        sheetRotate?: number
      }
      if (!p.questionId) {
        return { ok: false, message: '必须指定题目 id (questionId)' }
      }
      if (!p.box) {
        return {
          ok: false,
          message: '必须指定裁切区域 box: [ymin, xmin, ymax, xmax]（0~1000 范围）或 { x, y, width, height }',
        }
      }

      const s = getLatest()
      const found = pick(s, p.attemptId)
      if (!found) {
        return { ok: false, message: '找不到对应的考试记录' }
      }

      let src: string | undefined
      if (typeof p.sourceImage === 'number') {
        src = found.attempt.handwrittenImages?.[p.sourceImage]
      } else if (typeof p.sourceImage === 'string') {
        src = p.sourceImage
      }
      if (!src) {
        const ans = found.attempt.answers.find((a) => a.questionId === p.questionId)
        src = ans?.rawImage || ans?.image || found.attempt.handwrittenImages?.[0]
      }
      if (!src) {
        return {
          ok: false,
          message: '未找到手写原图，请确认学习者已上传答题图片，或在 sourceImage 中指定图片路径',
        }
      }

      const bridge = native().examHost
      if (!bridge?.cropImage) {
        return { ok: false, message: '当前运行环境不支持图片裁剪功能' }
      }

      const res = await bridge.cropImage({
        imagePath: src,
        box: p.box,
        rotate: p.rotate,
        sheetRotate: p.sheetRotate,
      })
      if (!res.ok || !res.croppedPath) {
        return { ok: false, message: '裁切失败: ' + (res.error || '未知错误') }
      }

      const nextStore = attachCroppedAnswerImage(
        getLatest(),
        found.exam.id,
        found.attempt.id,
        p.questionId,
        res.croppedPath,
      )
      set(nextStore)
      onToast(t('已为题目裁切出手写答案并贴在试卷上'))

      return {
        ok: true,
        message: '已成功裁切出答案部分并贴在题目 ' + p.questionId + ' 上。',
        croppedPath: res.croppedPath,
      }
    },

    explainExam: (payload: unknown) => {
      const p = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
      const raw = typeof p.content === 'string' ? p.content : typeof p.markdown === 'string' ? p.markdown : typeof p.text === 'string' ? p.text : ''
      if (!raw.trim()) {
        return { ok: false, message: '没给讲解正文：api.exam.explain({ content: "…markdown…", attemptId? })' }
      }
      const s = getLatest()
      const attemptId = typeof p.attemptId === 'string' ? p.attemptId : undefined
      const found = pick(s, attemptId)
      if (!found) return { ok: false, message: '这个知识点还没有可以讲解的考试。' }
      const r = applyExplanation(s, found.exam.id, found.attempt.id, raw)
      if (!r.ok) return { ok: false, message: r.message }
      set(r.store)
      /*
       * After grading is complete (score + explanation both present), **open this attempt's record
       * automatically**: the user is waiting for the error analysis. The record is an independent HTML
       * file node under the exam node (no more temporary 'paper copy' pages); opening it opens the file
       * itself. Go through openTabRef: this deps bundle is built fresh on call, the tab entry is fixed at
       * render time, and the ref always holds the current bundle.
       */
      const record = getNodeOfKind(r.store, attemptNodeId(found.attempt.id), 'file')
      const recordPath = record && record.data.fileKind === 'local' ? localPathOfFileNode(r.store, record) : null
      if (record && recordPath) {
        openTabRef.current({
          kind: 'local',
          path: recordPath,
          title: record.title,
          fileNodeId: record.id,
          goalId: record.goalId,
        })
        onToast(t('已写入错题讲解，作答记录已经打开'))
      } else {
        onToast(t('已写入错题讲解；作答记录文件稍后生成'))
      }
      return { ok: true, message: r.message }
    },
  }
}
