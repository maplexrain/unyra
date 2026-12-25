/**
 * Structured form (api.ask): the mentor asks, the user answers, and it goes back.
 *
 * Its own file because it carries a whole answer state (draft, which question, flip
 * direction) — unrelated to the message list or composer; putting it in AgentPanel would
 * only stretch those two thousand lines further.
 */

import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Check, ChevronLeft, ChevronRight, FileText, HelpCircle, Upload, X } from 'lucide-react'
import type { AskAnswer, AskAnswers, AskFileAttachment, AskFormPayload, AskQuestion } from '../../../agent/tools'
import { renderInline } from '../../../lib/markdown'
import { NO_AUTOFILL } from '../../../lib/autofill'
import { tryLocalFileFromEvent } from '../../../lib/nodeLink'
import { t } from '../../../i18n'

/* ---------- Structured form (api.ask) ---------- */

/** Local answer to one question */
interface AskDraft {
  picked: string[]
  other: string
  text: string
  sliderValue?: number
  rangeValue?: [number, number]
  files?: AskFileAttachment[]
}

const OTHER_ID = '__other__'

function initDraft(q: AskQuestion): AskDraft {
  const min = q.min ?? 0
  const max = q.max ?? 100
  return {
    picked: [],
    other: '',
    text: '',
    sliderValue: q.type === 'slider' ? (typeof q.defaultValue === 'number' ? q.defaultValue : min) : undefined,
    rangeValue: q.type === 'dual_slider' ? (Array.isArray(q.defaultValue) ? q.defaultValue : [min, max]) : undefined,
    files: q.type === 'upload' ? [] : undefined,
  }
}

/** Submitted answer → form draft: when viewing read-only, put the selected item, entered text and slider value back as they were. */
function draftFromAnswer(q: AskQuestion, answer?: AskAnswer): AskDraft {
  const base = initDraft(q)
  if (!answer) return base
  return {
    ...base,
    picked: [
      ...(answer.pickedIds ?? []),
      ...(answer.other ? [OTHER_ID] : []),
    ],
    other: answer.other ?? '',
    text: answer.text ?? '',
    sliderValue: answer.value ?? base.sliderValue,
    rangeValue: answer.rangeValue ?? base.rangeValue,
    files: answer.files ?? base.files,
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

/**
 * Form card opened by api.ask: single / multiple choice (both auto-add an 'other' that
 * can be filled in), short answer, single slider, dual slider (range) and file upload
 * attachment.
 */
export function AskFormCard({
  form,
  onSubmit,
  onCancel,
  hideTitle = false,
  readOnly = false,
  expired = false,
  submittedAnswers,
}: {
  form: AskFormPayload
  onSubmit: (answers: AskAnswers) => void
  onCancel: () => void
  /** If the bubble outer layer already has a title, do not repeat it in the card */
  hideTitle?: boolean
  /** Read-only review after submission: controls are non-editable, only question flip and filled content remain */
  readOnly?: boolean
  /** Expired: the whole layer grays out; everything except previous / next question is inoperable */
  expired?: boolean
  /** Answer snapshot at submission; read-only mode backfills from it */
  submittedAnswers?: AskAnswers
}) {
  const answerById = new Map((submittedAnswers ?? []).map((a) => [a.id, a]))
  const [drafts, setDrafts] = useState<Record<string, AskDraft>>(() =>
    Object.fromEntries(form.questions.map((q) => [q.id, draftFromAnswer(q, answerById.get(q.id))])),
  )
  /** Which question is showing now (index among **visible questions**); dir records the flip direction, the slide-in animation follows it */
  const [step, setStep] = useState(0)
  const [dir, setDir] = useState<1 | -1>(1)
  const [isDragging, setIsDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  /** The timer that auto-flips to the next question after a single-choice pick: must be cleared on another pick or on unmount */
  const advanceTimer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (advanceTimer.current !== null) window.clearTimeout(advanceTimer.current)
    },
    [],
  )

  const draftOf = (id: string): AskDraft => drafts[id] ?? initDraft(form.questions.find((x) => x.id === id) ?? { id, type: 'short', prompt: '', options: [] })
  /** Local file links (`unyra:file/…`) in the question stem open through the registered handler; otherwise the stem is plain text */
  const onStemClick = (e: MouseEvent<HTMLSpanElement>) => {
    if (tryLocalFileFromEvent(e)) e.preventDefault()
  }
  const patch = (id: string, next: Partial<AskDraft>) =>
    setDrafts((prev) => ({ ...prev, [id]: { ...(prev[id] ?? initDraft(form.questions.find((x) => x.id === id) ?? { id, type: 'short', prompt: '', options: [] })), ...next } }))

  /** Whether a question should show under the current answers */
  const visibleOf = (q: AskQuestion): boolean => {
    if (!q.when) return true
    const ref = form.questions.find((x) => x.id === q.when!.id)
    if (!ref) return false
    const d = draftOf(ref.id)
    const values = [
      ...d.picked,
      ...ref.options.filter((o) => d.picked.includes(o.id)).map((o) => o.label),
      d.other.trim(),
      d.sliderValue !== undefined ? String(d.sliderValue) : '',
      ...(d.files ? d.files.map((f) => f.name) : []),
    ]
    return q.when.oneOf.some((v) => values.includes(v))
  }
  const visible = form.questions.filter(visibleOf)

  const toggle = (q: AskQuestion, id: string) => {
    if (readOnly || expired) return
    const cur = draftOf(q.id)
    if (q.type === 'single') {
      patch(q.id, { picked: cur.picked.includes(id) ? [] : [id] })
    } else {
      patch(q.id, { picked: cur.picked.includes(id) ? cur.picked.filter((x) => x !== id) : [...cur.picked, id] })
    }
  }

  // Conditional questions appearing / disappearing can shrink visible: step is always clamped into the valid range.
  const idx = Math.min(step, Math.max(0, visible.length - 1))
  const q = visible[idx] ?? null
  const last = visible.length > 0 && idx === visible.length - 1

  const go = (next: number) => {
    if (next < 0 || next >= visible.length) return
    setDir(next > idx ? 1 : -1)
    setStep(next)
  }

  /** Single choice: auto-flip to the next question on pick (hold one beat so the selected state shows); the last question stays and waits for submission */
  const scheduleAdvance = () => {
    if (readOnly || expired) return
    if (advanceTimer.current !== null) window.clearTimeout(advanceTimer.current)
    if (!q || last) return
    const target = idx + 1
    advanceTimer.current = window.setTimeout(() => {
      advanceTimer.current = null
      setDir(1)
      setStep(target)
    }, 240)
  }

  const handleFiles = async (fileList: FileList | File[]) => {
    if (readOnly || expired || !q || q.type !== 'upload') return
    const newFiles: AskFileAttachment[] = []
    const maxBytes = (q.maxSizeMb ?? 32) * 1024 * 1024
    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i]
      if (file.size > maxBytes) {
        continue
      }
      let dataUrl: string | undefined
      if (file.type.startsWith('image/') || file.size < 5 * 1024 * 1024) {
        try {
          dataUrl = await readFileAsDataUrl(file)
        } catch {
          // ignore
        }
      }
      const filePath = (file as unknown as { path?: string }).path || undefined
      newFiles.push({
        name: file.name,
        size: file.size,
        type: file.type || 'application/octet-stream',
        path: filePath,
        dataUrl,
      })
      if (!q.multipleFiles) break
    }
    const curFiles = q.multipleFiles ? (draftOf(q.id).files ?? []) : []
    patch(q.id, { files: q.multipleFiles ? [...curFiles, ...newFiles] : newFiles })
  }

  const submit = () => {
    if (readOnly || expired) return
    const answers: AskAnswers = visible.map((q0) => {
      const d = draftOf(q0.id)
      const pickedIds = d.picked.filter((x) => x !== OTHER_ID)
      const picked = q0.options.filter((o) => pickedIds.includes(o.id)).map((o) => o.label)
      const choseOther = d.picked.includes(OTHER_ID)
      const other = d.other.trim()
      const base = { id: q0.id, type: q0.type, prompt: q0.prompt }
      if (q0.type === 'short') {
        return { ...base, ...(d.text.trim() ? { text: d.text.trim() } : {}) }
      }
      if (q0.type === 'slider') {
        return { ...base, value: d.sliderValue ?? (q0.min ?? 0) }
      }
      if (q0.type === 'dual_slider') {
        return { ...base, rangeValue: d.rangeValue ?? [q0.min ?? 0, q0.max ?? 100] }
      }
      if (q0.type === 'upload') {
        return { ...base, ...(d.files && d.files.length ? { files: d.files } : {}) }
      }
      return {
        ...base,
        ...(picked.length ? { picked } : {}),
        ...(pickedIds.length ? { pickedIds } : {}),
        ...(choseOther && other ? { other } : {}),
      }
    })
    onSubmit(answers)
  }

  return (
    <div
      className={
        'moji-bloom-up-in mb-2 ' +
        (hideTitle
          ? 'border-0 bg-transparent shadow-none '
          : 'rounded-xl border bg-card ' +
            (readOnly ? 'border-line-strong/70' : 'border-seal/40')) +
        (expired ? ' pointer-events-none grayscale' : '')
      }
      data-ask-form-readonly={readOnly ? 'true' : undefined}
      data-ask-form-expired={expired ? 'true' : undefined}
    >
      <div className="flex items-center gap-1.5 border-b border-line px-3 py-2">
        {!hideTitle && (
          <>
            <HelpCircle size={13} className="shrink-0 text-seal" />
            <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink-strong">
              {form.title || t('The tutor wants to confirm a few things first')}
            </span>
          </>
        )}
        {visible.length > 0 && (
          <span className={'shrink-0 tabular-nums text-[10.5px] text-ink-faint' + (hideTitle ? ' ml-auto' : '')}>
            {t('Question {0} / {1}', idx + 1, visible.length)}
          </span>
        )}
      </div>
      {/* Answer progress: a 2px thin line, growing one segment per question flip — the corner of your eye knows how much remains */}
      {visible.length > 0 && (
        <div className="h-0.5 bg-line/60">
          <div
            className="h-full bg-seal/60 transition-[width] duration-200 ease-out"
            style={{ width: Math.round(((idx + 1) / visible.length) * 100) + '%' }}
          />
        </div>
      )}

      {/*
        Question body: only one at a time. The key carries question id and direction — flipping
        back to the same question from the other direction replays the animation, so the reader
        can tell it was flipped back.
      */}
      {q ? (
        <div
          key={q.id + (dir === 1 ? ':f' : ':b')}
          className={'moji-step-in-' + (dir === 1 ? 'forward' : 'back') + ' max-h-[46vh] space-y-3 overflow-y-auto px-3 py-2.5'}
        >
          <div>
            <div className="flex items-baseline gap-1.5">
              {/* Question stems and options may carry $…$ formulas (inline formulas are the
                  most common when the model writes questions). Go through renderInline rather
                  than plain text: it strips the single-paragraph <p> wrapper and runs DOMPurify,
                  exactly the same rendering as options in the exam window (see components/exam/ExamWindow).
                  The original o.label / q.prompt is what goes back to the model; only the display changes here. */}
              <span
                onClick={onStemClick}
                className="text-[12px] font-medium leading-relaxed text-ink"
                dangerouslySetInnerHTML={{ __html: renderInline(q.prompt) }}
              />
              {/*
                Questions marked userInfo: the answer is written directly into the user profile
                on submission (see applyAskToProfile in learn/useAgent). This must be said on the
                spot — the user has the right to know which answer gets saved, instead of finding
                the profile changed later in settings.
              */}
              {q.userInfo && (
                <span
                  title={t('This answer is saved straight into your profile (view or clear it under the avatar menu → "User"); the tutor will not need to ask again')}
                  className="shrink-0 rounded bg-seal/10 px-1.5 py-px text-[10px] text-seal-deep"
                >
                  {t('Save to my profile')}
                </span>
              )}
            </div>
            {q.type === 'single' || q.type === 'multiple' ? (
              <div className="mt-1 flex flex-col gap-1">
                {q.options.map((o) => {
                  const checked = draftOf(q.id).picked.includes(o.id)
                  /*
                    On the last single-choice question, the selected option itself becomes the submit
                    button: tapping it once more submits every answer. For quick yes/no or either-or
                    questions this saves the extra glance at the 'submit' button in the corner; pick
                    another option to change the answer, and the checked state follows.
                  */
                  const quickSubmit = !readOnly && last && q.type === 'single' && checked && o.id !== OTHER_ID
                  if (quickSubmit) {
                    return (
                      <button
                        key={o.id}
                        type="button"
                        onClick={submit}
                        title={t('Click again to submit all answers')}
                        className="flex items-center gap-2 rounded-lg border border-seal bg-seal px-2.5 py-1.5 text-[12px] text-paper transition hover:bg-seal-deep"
                      >
                        <Check size={13} className="shrink-0" />
                        <span className="min-w-0 flex-1 text-left" dangerouslySetInnerHTML={{ __html: renderInline(o.label) }} />
                        <span className="shrink-0 text-[10.5px] font-medium opacity-90">{t('Submit')}</span>
                      </button>
                    )
                  }
                  return (
                    <label
                      key={o.id}
                      className={
                        'flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] transition ' +
                        (readOnly ? 'cursor-default ' : 'cursor-pointer ') +
                        (checked
                          ? 'border-seal/50 bg-seal/[0.07] text-ink-strong'
                          : 'border-line bg-paper/60 text-ink hover:border-line-strong')
                      }
                    >
                      <input
                        type={q.type === 'single' ? 'radio' : 'checkbox'}
                        name={'moji-ask-' + q.id}
                        checked={checked}
                        disabled={readOnly}
                        onChange={() => {
                          toggle(q, o.id)
                          // Advance after a single choice is picked (see scheduleAdvance); unchecking does not advance
                          if (q.type === 'single' && !checked) scheduleAdvance()
                        }}
                        className="accent-[var(--color-seal)]"
                      />
                      <span className="min-w-0 flex-1" dangerouslySetInnerHTML={{ __html: renderInline(o.label) }} />
                      <span className="shrink-0 font-mono text-[10px] text-ink-faint">{o.id}</span>
                    </label>
                  )
                })}
                {/* 'Other': selecting it reveals the extra input */}
                <label
                  className={
                    'flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] transition ' +
                    (readOnly ? 'cursor-default ' : 'cursor-pointer ') +
                    (draftOf(q.id).picked.includes(OTHER_ID)
                      ? 'border-seal/50 bg-seal/[0.07] text-ink-strong'
                      : 'border-line bg-paper/60 text-ink hover:border-line-strong')
                  }
                >
                  <input
                    type={q.type === 'single' ? 'radio' : 'checkbox'}
                    checked={draftOf(q.id).picked.includes(OTHER_ID)}
                    disabled={readOnly}
                    onChange={() => {
                      // Selecting 'Other' does NOT auto-advance: the user still types in the extra box;
                      // moving away right after tap would be the worst interaction; only other options auto-advance
                      toggle(q, OTHER_ID)
                    }}
                    className="accent-[var(--color-seal)]"
                  />
                  <span className="shrink-0">{t('Other: ')}</span>
                  <input
                    value={draftOf(q.id).other}
                    readOnly={readOnly}
                    onFocus={() => {
                      if (!readOnly && !draftOf(q.id).picked.includes(OTHER_ID)) toggle(q, OTHER_ID)
                    }}
                    onChange={(e) => patch(q.id, { other: e.target.value })}
                    placeholder={t('Write here')}
                    className="min-w-0 flex-1 bg-transparent text-[12px] text-ink outline-none placeholder:text-ink-faint"
                    {...NO_AUTOFILL}
                  />
                </label>
              </div>
            ) : q.type === 'short' ? (
              <textarea
                value={draftOf(q.id).text}
                readOnly={readOnly}
                onChange={(e) => patch(q.id, { text: e.target.value })}
                rows={2}
                placeholder={t('Answer here…')}
                className="mt-1 w-full resize-y rounded-lg border border-line bg-paper/60 px-2.5 py-1.5 text-[12px] text-ink outline-none transition placeholder:text-ink-faint focus:border-seal/50"
                {...NO_AUTOFILL}
              />
            ) : q.type === 'slider' ? (
              <div className="mt-1 rounded-lg border border-line bg-paper/50 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-medium text-ink-soft">{t('Current value')}</span>
                  <span className="inline-flex items-center gap-1 rounded bg-seal/10 px-2 py-0.5 text-[12px] font-bold text-seal-deep tabular-nums">
                    {draftOf(q.id).sliderValue ?? (q.min ?? 0)}
                    {q.unit && <span className="text-[10px] font-normal">{q.unit}</span>}
                  </span>
                </div>
                <div className="relative flex items-center py-1">
                  <input
                    type="range"
                    min={q.min ?? 0}
                    max={q.max ?? 100}
                    step={q.step ?? 1}
                    value={draftOf(q.id).sliderValue ?? (q.min ?? 0)}
                    disabled={readOnly}
                    onChange={(e) => patch(q.id, { sliderValue: Number(e.target.value) })}
                    className="w-full accent-seal cursor-pointer h-2 rounded-lg bg-line/80"
                  />
                </div>
                <div className="flex justify-between text-[10.5px] text-ink-faint tabular-nums">
                  <span>{q.min ?? 0}{q.unit}</span>
                  <span>{q.max ?? 100}{q.unit}</span>
                </div>
              </div>
            ) : q.type === 'dual_slider' ? (() => {
              const min = q.min ?? 0
              const max = q.max ?? 100
              const step = q.step ?? 1
              const range = draftOf(q.id).rangeValue ?? [min, max]
              const [low, high] = range
              const span = max - min || 1
              const lowPct = Math.max(0, Math.min(100, ((low - min) / span) * 100))
              const highPct = Math.max(0, Math.min(100, ((high - min) / span) * 100))

              return (
                <div className="mt-1 rounded-lg border border-line bg-paper/50 p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11.5px] font-medium text-ink-soft">{t('Select range')}</span>
                    <span className="inline-flex items-center gap-1 rounded bg-seal/10 px-2 py-0.5 text-[12px] font-bold text-seal-deep tabular-nums">
                      <span>{low}</span>
                      <span className="text-ink-faint font-normal">~</span>
                      <span>{high}</span>
                      {q.unit && <span className="text-[10px] font-normal">{q.unit}</span>}
                    </span>
                  </div>
                  <div className="relative h-6 flex items-center">
                    <div className="absolute inset-x-0 h-2 rounded-lg bg-line/80" />
                    <div
                      className="absolute h-2 rounded-lg bg-seal/70"
                      style={{ left: `${lowPct}%`, width: `${Math.max(0, highPct - lowPct)}%` }}
                    />
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={step}
                      value={low}
                      disabled={readOnly}
                      onChange={(e) => {
                        const v = Math.min(Number(e.target.value), high)
                        patch(q.id, { rangeValue: [v, high] })
                      }}
                      className="absolute inset-x-0 w-full pointer-events-none appearance-none bg-transparent cursor-pointer [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-seal [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-card [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:shadow-sm z-10"
                    />
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={step}
                      value={high}
                      disabled={readOnly}
                      onChange={(e) => {
                        const v = Math.max(Number(e.target.value), low)
                        patch(q.id, { rangeValue: [low, v] })
                      }}
                      className="absolute inset-x-0 w-full pointer-events-none appearance-none bg-transparent cursor-pointer [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-seal [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-card [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:shadow-sm z-20"
                    />
                  </div>
                  <div className="flex justify-between text-[10.5px] text-ink-faint tabular-nums">
                    <span>{min}{q.unit}</span>
                    <span>{max}{q.unit}</span>
                  </div>
                </div>
              )
            })() : q.type === 'upload' ? (
              <div className="mt-1 space-y-2">
                <div
                  onDragOver={(e) => { e.preventDefault(); setIsDragging(true) }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setIsDragging(false)
                    if (e.dataTransfer.files?.length) {
                      void handleFiles(e.dataTransfer.files)
                    }
                  }}
                  onClick={() => { if (!readOnly) fileInputRef.current?.click() }}
                  className={
                    'flex flex-col items-center justify-center rounded-lg border-2 border-dashed p-4 text-center transition-colors ' +
                    (readOnly
                      ? 'cursor-default border-line/60 bg-paper/30 text-ink-faint '
                      : 'cursor-pointer ') +
                    (isDragging && !readOnly
                      ? 'border-seal bg-seal/10 text-seal-deep'
                      : !readOnly
                        ? 'border-line/80 hover:border-seal/50 bg-paper/40 hover:bg-paper/70 text-ink-soft'
                        : '')
                  }
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple={q.multipleFiles}
                    accept={q.accept}
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void handleFiles(e.target.files)
                      }
                      e.target.value = ''
                    }}
                    className="hidden"
                  />
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-seal/10 text-seal mb-2">
                    <Upload size={16} />
                  </div>
                  <div className="text-[12px] font-medium text-ink">
                    {readOnly ? t('Submitted; attachments cannot be changed') : t('Click or drag files here to upload')}
                  </div>
                  {!readOnly && (
                    <div className="text-[10.5px] text-ink-faint mt-0.5">
                      {q.accept ? `${t('Supported formats: {0}', q.accept)} · ` : ''}
                      {t('Max {0}MB', q.maxSizeMb ?? 32)}
                      {q.multipleFiles ? ` · ${t('Multiple files allowed')}` : ''}
                    </div>
                  )}
                </div>

                {draftOf(q.id).files && draftOf(q.id).files!.length > 0 && (
                  <div className="space-y-1 mt-2">
                    <div className="text-[10.5px] font-semibold text-ink-soft">
                      {t('Attached files ({0})', draftOf(q.id).files!.length)}
                    </div>
                    <div className="space-y-1 max-h-36 overflow-y-auto">
                      {draftOf(q.id).files!.map((file, fIdx) => (
                        <div
                          key={fIdx}
                          className="flex items-center gap-2 rounded-lg border border-line bg-card p-2 text-[11.5px]"
                        >
                          {file.type.startsWith('image/') && file.dataUrl ? (
                            <img
                              src={file.dataUrl}
                              alt={file.name}
                              className="h-8 w-8 rounded object-cover border border-line shrink-0"
                            />
                          ) : (
                            <div className="flex h-8 w-8 items-center justify-center rounded bg-line/50 text-ink-soft shrink-0">
                              <FileText size={16} />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium text-ink" title={file.name}>
                              {file.name}
                            </div>
                            <div className="text-[10px] text-ink-faint tabular-nums">
                              {formatBytes(file.size)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              const cur = draftOf(q.id).files ?? []
                              patch(q.id, { files: cur.filter((_, idx0) => idx0 !== fIdx) })
                            }}
                            className="flex h-6 w-6 items-center justify-center rounded text-ink-faint hover:text-rose-500 hover:bg-rose-500/10 transition cursor-pointer"
                            title={t('Remove attachment')}
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="px-3 py-2.5 text-[11.5px] text-ink-faint">
          {t('Your earlier choices skipped all remaining questions — just submit.')}
        </div>
      )}

      <div className="pointer-events-auto flex items-center gap-2 border-t border-line px-3 py-2">
        <button
          type="button"
          onClick={() => go(idx - 1)}
          disabled={idx === 0}
          title={t('Previous question (answers are kept)')}
          className="flex shrink-0 items-center gap-0.5 rounded-lg px-2 py-1 text-[11.5px] text-ink-soft transition hover:bg-line/60 hover:text-ink disabled:pointer-events-none disabled:opacity-35"
        >
          <ChevronLeft size={12} />
          {t('Previous question')}
        </button>
        <span className="min-w-0 flex-1 truncate text-[10.5px] text-ink-faint">
          {expired
            ? t('Expired · view only, no further answers')
            : readOnly
              ? t('Submitted · read-only review, answers stay in the form')
              : t('Answer what you like; leaving blanks and submitting directly is fine too — the form closes itself after a minute of no activity')}
        </span>
        {!readOnly && !expired && (
          <button
            type="button"
            onClick={onCancel}
            className="shrink-0 rounded-lg px-2.5 py-1 text-[11.5px] text-ink-soft transition hover:bg-line/60 hover:text-ink"
          >
            {t('Not answering')}
          </button>
        )}
        {expired ? (
          last || !q ? (
            <span className="shrink-0 px-2.5 py-1 text-[11px] text-ink-faint">
              {t('Expired')}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => go(idx + 1)}
              title={t('Next question (answers are kept)')}
              className="flex shrink-0 items-center gap-0.5 rounded-lg px-3 py-1.5 text-[11.5px] font-medium text-ink-soft transition hover:text-ink"
            >
              {t('Next question')}
              <ChevronRight size={12} />
            </button>
          )
        ) : readOnly ? (
          last || !q ? (
            <span className="shrink-0 rounded-lg bg-line/35 px-2.5 py-1 text-[11px] text-ink-faint">
              {t('Submitted')}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => go(idx + 1)}
              title={t('Next question (answers are kept)')}
              className="flex shrink-0 items-center gap-0.5 rounded-lg px-3 py-1.5 text-[11.5px] font-medium text-ink-soft transition hover:text-ink"
            >
              {t('Next question')}
              <ChevronRight size={12} />
            </button>
          )
        ) : last || !q ? (
          <button
            type="button"
            onClick={submit}
            className="flex shrink-0 items-center gap-1 rounded-lg bg-ink px-3 py-1.5 text-[11.5px] font-medium text-paper transition hover:bg-ink-strong"
          >
            <Check size={12} />
            {t('Submit')}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => go(idx + 1)}
            title={t('Next question (answers are kept)')}
            className="flex shrink-0 items-center gap-0.5 rounded-lg px-3 py-1.5 text-[11.5px] font-medium text-ink-soft transition hover:text-ink"
          >
            {t('Next question')}
            <ChevronRight size={12} />
          </button>
        )}
      </div>
    </div>
  )
}
