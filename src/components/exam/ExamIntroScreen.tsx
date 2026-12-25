/*
 * This file owns the exam window's **opening guidance panel** (the intro-stage screen) —
 * sheet attributes, a compact 4-item metrics bar, exam-room rules notice, the 'force submit at
 * deadline' toggle and start / exit buttons. Pure presentational component: props item by item
 * + inline callbacks; the start and exit actions are passed in by the host (ExamWindow.tsx
 * facade).
 *
 * Moved over unchanged from ExamWindow.tsx (comments came with it).
 */
import { Award, Play, ShieldCheck, X } from 'lucide-react'
import Switch from '../Switch'
import type { ExamWindowState } from '../../learn/useExamBridge'
import { EXAM_KIND_LABEL, EXAM_LEVEL_LABEL, EXAM_PASS_RATIO } from '../../learn/exam'
import { t } from '../../i18n'

/** Compact opening guidance panel */
export function IntroScreen({
  state,
  forceSubmit,
  onForceSubmit,
  onStart,
  onQuit,
}: {
  state: ExamWindowState
  forceSubmit: boolean
  onForceSubmit: (v: boolean) => void
  onStart: () => void
  onQuit: () => void
}) {
  const limit = state.minutes > 0 ? t('{0} min', state.minutes) : t('No time limit')
  const passScore = Math.round(state.totalPoints * EXAM_PASS_RATIO)
  const openBook = state.kind === 'openbook'

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-[480px] rounded-xl border border-line-strong bg-card p-5 shadow-lg">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-seal/10 text-seal">
            <Award size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded bg-line/60 px-1.5 py-px text-[10.5px] font-medium text-ink-soft">
                {t(EXAM_KIND_LABEL[state.kind])}
              </span>
              <span className="rounded bg-line/60 px-1.5 py-px text-[10.5px] font-medium text-ink-soft">
                {t(EXAM_LEVEL_LABEL[state.level])}
              </span>
              <span className="rounded bg-seal/10 px-1.5 py-px text-[10.5px] font-medium text-seal-deep">
                {limit}
              </span>
            </div>
            <h1 className="mt-1 truncate text-[16px] font-bold text-ink-strong">{state.title}</h1>
          </div>
        </div>

        {/* Compact 4-metric strip */}
        <div className="mt-4 grid grid-cols-4 gap-2">
          <div className="rounded border border-line/70 bg-paper/40 p-2 text-center">
            <div className="text-[10px] text-ink-faint">{t('Questions')}</div>
            <div className="mt-0.5 text-[14px] font-bold text-ink-strong tabular-nums">
              {state.questions.length} <span className="text-[10px] font-normal text-ink-faint">{t('questions')}</span>
            </div>
          </div>
          <div className="rounded border border-line/70 bg-paper/40 p-2 text-center">
            <div className="text-[10px] text-ink-faint">{t('Full score')}</div>
            <div className="mt-0.5 text-[14px] font-bold text-ink-strong tabular-nums">
              {state.totalPoints} <span className="text-[10px] font-normal text-ink-faint">{t('pts')}</span>
            </div>
          </div>
          <div className="rounded border border-line/70 bg-paper/40 p-2 text-center">
            <div className="text-[10px] text-ink-faint">{t('Time limit')}</div>
            <div className="mt-0.5 text-[13px] font-bold text-ink-strong">{limit}</div>
          </div>
          <div className="rounded border border-line/70 bg-paper/40 p-2 text-center">
            <div className="text-[10px] text-ink-faint">{t('Passing score')}</div>
            <div className="mt-0.5 text-[14px] font-bold text-ok-deep tabular-nums">
              {passScore} <span className="text-[10px] font-normal text-ink-faint">{t('pts')}</span>
            </div>
          </div>
        </div>

        {/* Rules notice */}
        <div className="mt-3.5 rounded-lg border border-line bg-paper/30 p-3">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-strong">
            <ShieldCheck size={13} className="text-seal" />
            <span>{openBook ? t('Open-book Exam Instructions') : t('Exam Instructions & Code of Conduct')}</span>
          </div>
          <ul className="mt-1.5 flex flex-col gap-1 text-[11px] leading-relaxed text-ink-soft">
            {openBook ? (
              <>
                <li>· {t('The open-book exam does not go fullscreen, does not black out the main window, and does not record tab switches, so you can open and browse materials normally.')}</li>
                <li>· {t('After starting, matching answer text in every file preview breathes with a highlight; click a blank in the question first, then click the highlighted text in the material.')}</li>
                <li>· {t('If you cannot find it, double-click the blank to type; a mismatch is reported immediately and clears the blank.')}</li>
                <li>· {t('After more than 3 misses on the same blank the reference answer appears; miss counts are recorded in this attempt.')}</li>
              </>
            ) : (
              <>
                <li>· {t('Once started, this window goes fullscreen and the Unyra main window is covered with a dark mask, so documents cannot be peeked at while answering.')}</li>
                <li>· {t('Once started there are only two ways out: **submit** or **abandon**; abandoning records a straight 0, with no grading and no explanations.')}</li>
                <li>· {t('Per-question time is derived from when you settle each answer (this timestamp minus the last); no timing actions are needed from you.')}</li>
                <li>· {t('Answers and window switches are recorded; the tutor uses them to judge your weak spots.')}</li>
              </>
            )}
          </ul>
        </div>

        {state.minutes > 0 && (
          <div className="mt-3 rounded-lg border border-line bg-paper/50 px-3 py-2 text-[11.5px]">
            <Switch
              on={forceSubmit}
              onChange={onForceSubmit}
              label={t('Force-submit at the deadline')}
              hint={t('Turn it off to keep answering: how far over time and which answers were overtime all get recorded — you will not be accused of cheating for it')}
            />
          </div>
        )}

        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={onStart}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-seal px-4 py-2 text-[12px] font-semibold text-paper shadow-2xs transition hover:bg-seal-deep active:scale-[0.99]"
          >
            <Play size={13} fill="currentColor" />
            {t('Start the exam')}
          </button>
          <button
            type="button"
            onClick={onQuit}
            className="flex items-center justify-center gap-1 rounded-lg border border-line bg-paper/60 px-3.5 py-2 text-[12px] text-ink-soft transition hover:bg-line/60 hover:text-ink"
          >
            <X size={13} />
            {t('Quit (nothing happens)')}
          </button>
        </div>
      </div>
    </div>
  )
}
