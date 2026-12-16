/**
 * The exam.* group: assembles the exam capabilities given by the workspace into the set the
 * sandbox needs (SandboxOptions.exam).
 *
 * Split out of learn/agentOps (see docs/refactor-plan.md 3.5): after the split, the rule
 * 'reads always succeed, writes check the phase' and its surrounding explanation stay together.
 */

import { EXAM_ACTIONS, type ExamToolDeps, type SandboxOptions } from '../../agent/tools'

/**
 * Assemble the workspace's exam capabilities into the set the sandbox needs (SandboxOptions.exam).
 *
 * Extracted so it can be pinned by Node probes: this layer only translates 'allowed or not +
 * turn the return value into ok/content', but it was the site of the 'read blocked as a write'
 * incident: exam.read used to go through a phase check, and with no paper pending grading it
 * returned {ok:false}, so 'checking whether a paper exists' was judged a failed call. The rule
 * is now fixed here: **reads always succeed; only writes check the phase**.
 *
 * The phase is read once at assembly time (same as before): it cannot change within one turn —
 * any change waits until the turn ends and the learner submits. **Grading and wrong-answer
 * explanation are both in the grading phase**: they are two steps of one workflow, the second
 * right after the first, and must not be blocked by themselves in between.
 */
export function makeExamTool(deps: ExamToolDeps): NonNullable<SandboxOptions['exam']> {
  const allow = EXAM_ACTIONS[deps.stage()]
  return {
    create: (payload) => {
      if (!allow.includes('create')) {
        return {
          ok: false,
          content:
            '现在不能出题：这个知识点有一次考试正等着收尾（判分或错题讲解）。' +
            '先 api.exam.read() 看那一次，api.exam.grade(...) 判分、api.exam.explain(...) 写讲解，再想出新的。',
        }
      }
      const r = deps.createExam({
        title: payload.title,
        kind: payload.kind,
        level: payload.level,
        minutes: payload.minutes,
        questions: payload.questions,
      })
      return { ok: r.ok, content: r.message }
    },
    // Reads do not check the phase: no paper is an answer, not a failure (see the explanation above)
    read: (query) => ({ ok: true, content: deps.readExam(query) }),
    grade: (payload) => {
      if (!allow.includes('grade')) {
        return {
          ok: false,
          content: '现在没有待判分的考试——判分要先有学习者交上来的卷子。想看当前有什么，用 api.exam.read()。',
        }
      }
      const r = deps.gradeExam(payload)
      return { ok: r.ok, content: r.message, ...(r.result ? { result: r.result } : {}) }
    },
    rotateSheet: async (payload) => {
      if (!allow.includes('rotateSheet')) {
        return {
          ok: false,
          content: '现在不能旋转答卷：只有在交卷阅卷阶段才能旋转手写答卷。',
        }
      }
      if (!deps.rotateSheet) {
        return { ok: false, content: '当前环境未提供旋转答卷能力。' }
      }
      const r = (await deps.rotateSheet(payload)) as { ok: boolean; message: string; images?: unknown }
      return { ok: r.ok, content: r.message, ...(Array.isArray(r.images) ? { images: r.images } : {}) }
    },
    previewCrop: async (payload) => {
      if (!allow.includes('previewCrop')) {
        return {
          ok: false,
          content: '现在不能进行裁切预检：只有在交卷阅卷阶段才能预检手写答案裁切范围。',
        }
      }
      if (!deps.previewCrop) {
        return { ok: false, content: '当前环境未提供裁切预检能力。' }
      }
      const r = (await deps.previewCrop(payload)) as { ok: boolean; message: string; images?: unknown }
      return { ok: r.ok, content: r.message, ...(Array.isArray(r.images) ? { images: r.images } : {}) }
    },
    cropAnswer: async (payload) => {
      if (!allow.includes('cropAnswer')) {
        return {
          ok: false,
          content: '现在不能裁切答案：只有交卷待批改时才能裁切手写答案。',
        }
      }
      if (!deps.cropAnswer) {
        return { ok: false, content: '当前环境未提供裁切答案能力。' }
      }
      const r = await deps.cropAnswer(payload)
      return { ok: r.ok, content: r.message }
    },
    explain: (payload) => {
      if (!allow.includes('explain')) {
        return {
          ok: false,
          content:
            '现在没有需要讲解的考试——错题讲解只针对刚判完、还缺讲解的那一次。' +
            '先 api.exam.read() 看清楚是哪一次。',
        }
      }
      const r = deps.explainExam(payload)
      return { ok: r.ok, content: r.message }
    },
    remove: (payload) => {
      if (!allow.includes('delete')) {
        return { ok: false, content: '有一次考试正等着收尾（判分或讲解），先把它做完再动别的卷子。' }
      }
      const r = deps.deleteExam(typeof payload.id === 'string' ? payload.id : undefined)
      return { ok: r.ok, content: r.message }
    },
  }
}
