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
            'Cannot create an exam right now: this knowledge point has an exam awaiting completion (grading or wrong-answer explanation). ' +
            'First api.exam.read() that attempt, grade with api.exam.grade(...), write explanations with api.exam.explain(...), then create a new one.',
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
    bank: (query) => ({
      ok: true,
      content: deps.readQuestionBank ? deps.readQuestionBank(query) : JSON.stringify({ count: 0, questions: [] }),
    }),
    grade: (payload) => {
      if (!allow.includes('grade')) {
        return {
          ok: false,
          content: 'No exam awaiting grading — grading requires an attempt submitted by the learner. Use api.exam.read() to see what exists.',
        }
      }
      const r = deps.gradeExam(payload)
      return { ok: r.ok, content: r.message, ...(r.result ? { result: r.result } : {}) }
    },
    rotateSheet: async (payload) => {
      if (!allow.includes('rotateSheet')) {
        return {
          ok: false,
          content: 'Cannot rotate the answer sheet right now: handwritten answer sheets can only be rotated during the grading stage.',
        }
      }
      if (!deps.rotateSheet) {
        return { ok: false, content: 'This environment does not provide answer sheet rotation.' }
      }
      const r = (await deps.rotateSheet(payload)) as { ok: boolean; message: string; images?: unknown }
      return { ok: r.ok, content: r.message, ...(Array.isArray(r.images) ? { images: r.images } : {}) }
    },
    previewCrop: async (payload) => {
      if (!allow.includes('previewCrop')) {
        return {
          ok: false,
          content: 'Cannot preview crop right now: handwritten answer crop ranges can only be previewed during the grading stage.',
        }
      }
      if (!deps.previewCrop) {
        return { ok: false, content: 'This environment does not provide crop preview.' }
      }
      const r = (await deps.previewCrop(payload)) as { ok: boolean; message: string; images?: unknown }
      return { ok: r.ok, content: r.message, ...(Array.isArray(r.images) ? { images: r.images } : {}) }
    },
    cropAnswer: async (payload) => {
      if (!allow.includes('cropAnswer')) {
        return {
          ok: false,
          content: 'Cannot crop answers right now: handwritten answers can only be cropped when an attempt awaits grading.',
        }
      }
      if (!deps.cropAnswer) {
        return { ok: false, content: 'This environment does not provide answer cropping.' }
      }
      const r = await deps.cropAnswer(payload)
      return { ok: r.ok, content: r.message }
    },
    explain: (payload) => {
      if (!allow.includes('explain')) {
        return {
          ok: false,
          content:
            'No exam awaiting explanation — wrong-answer explanations only apply to the attempt just graded that still lacks one. ' +
            'First api.exam.read() to see which attempt it is.',
        }
      }
      const r = deps.explainExam(payload)
      return { ok: r.ok, content: r.message }
    },
    remove: (payload) => {
      if (!allow.includes('delete')) {
        return { ok: false, content: 'An exam awaits completion (grading or explanation); finish it before touching other papers.' }
      }
      const r = deps.deleteExam(typeof payload.id === 'string' ? payload.id : undefined)
      return { ok: r.ok, content: r.message }
    },
  }
}
