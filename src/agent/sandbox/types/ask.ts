/**
 * What this file owns: the sandbox type contract's **ask (structured form)** group — shapes of
 * questions, payload, and answers (after normalizeAskForm normalization).
 * It was split out of src/agent/sandbox/types.ts by API capability group. Shapes are unchanged and
 * everything is re-exported verbatim through the src/agent/sandbox/types.ts facade, so callers
 * keep their import paths.
 */
import type { ProfileField } from '../../../user/fields'

/* ---------- ask: structured form ---------- */

/** One question's option: the model may pass a string directly (id assigned automatically), or { id, label } */
export interface AskOption {
  id: string
  label: string
}

export type AskQuestionType = 'single' | 'multiple' | 'short' | 'slider' | 'dual_slider' | 'upload'

export interface AskFileAttachment {
  name: string
  size: number
  type: string
  path?: string
  dataUrl?: string
}

/** One question in the form (shape after normalizeAskForm normalization) */
export interface AskQuestion {
  /** Question id; assigned q1, q2… automatically when the model omits it */
  id: string
  /** single single-choice / multiple multi-choice / short short-answer / slider single slider / dual_slider dual slider / upload file attachment */
  type: AskQuestionType
  prompt: string
  /** Required for single / multiple (2~8 items); always an empty array for the other types */
  options: AskOption[]
  /**
   * Conditional show: this question appears only when the answer to some earlier question matches
   * oneOf — "what was selected earlier affects what is asked later" relies on it. oneOf matches
   * option ids, option labels, and the "other" supplement input's original text exactly.
   */
  when?: { id: string; oneOf: string[] } | null
  /**
   * Which profile field this question's answer should be written into (see ProfileField in
   * user/fields, e.g. 'education').
   *
   * When marked, the answer lands directly in the profile **at the moment the user submits**
   * (patchFromAnswers in user/fields); the tutor need not update once more — the lazy way to "ask
   * for whatever the profile is missing", and the only structured profile-completion channel.
   * Unmarked is an ordinary question, just chatting.
   */
  userInfo?: ProfileField
  /**
   * **No required question** (the old required field is removed): a question the user cannot be
   * bothered to answer should be left blank — blank in the returned answers carries only
   * id/type/prompt, it is not an error, the model must not press for an answer.
   */

  // --- slider component (slider / dual_slider) ---
  /** Slider minimum, default 0 */
  min?: number
  /** Slider maximum, default 100 */
  max?: number
  /** Slider step, default 1 */
  step?: number
  /** Unit or suffix (e.g. '%', 'px', 'points', 'years') */
  unit?: string
  /** Default value: number for single slider, [number, number] for dual slider */
  defaultValue?: number | [number, number]

  // --- upload component (upload) ---
  /** Allowed file-type filter (e.g. 'image/*', '.pdf,.docx,.txt') */
  accept?: string
  /** Whether multiple files are allowed, default false */
  multipleFiles?: boolean
  /** Max file size (MB), default 32MB */
  maxSizeMb?: number
}

/** Payload of one ask: questions already normalized and validated by normalizeAskForm */
export interface AskFormPayload {
  title: string
  questions: AskQuestion[]
}

/** The user's answer to one question */
export interface AskAnswer {
  id: string
  type: AskQuestionType
  prompt: string
  /** single / multiple: the selected option's label */
  picked?: string[]
  /** single / multiple: the selected option's id */
  pickedIds?: string[]
  /** Supplement the user entered when "other" was selected */
  other?: string
  /** short: the body the user entered */
  text?: string
  /** slider: single slider value */
  value?: number
  /** dual_slider: dual slider range [low, high] */
  rangeValue?: [number, number]
  /** upload: list of file attachments the user uploaded */
  files?: AskFileAttachment[]
}

/** Answer set after form submission (shape of answers in ask's return value) */
export type AskAnswers = AskAnswer[]

