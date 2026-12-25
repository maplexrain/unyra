/**
 * 'Work status' test panel on the right of the developer console.
 *
 * Samples are built from in-memory fixtures and handed to the same WorkDock rendered below
 * the message list — the real component is verified, not a fake component with a separate
 * preview style. It reads and writes no user data.
 *
 * Each 'render test' click switches a sample: running → completed → errored, covering
 * status, elapsed time, the second dynamic row and the pause / stop / start buttons; when the
 * fixture updates the component remounts, so the previous state is not reused.
 */
import { useMemo, useState } from 'react'
import { FlaskConical, Play } from 'lucide-react'
import type { WorkSession } from '../../agent/types'
import { type WorkInlineRun, type WorkInlineSource } from '../../lib/workInline'
import { t } from '../../i18n'
import { WorkDock } from '../agent/panel/WorkDock'

type WorkCaseId = 'running' | 'done' | 'error'

const CASE_ORDER: WorkCaseId[] = ['running', 'done', 'error']
const WORK_ID = 'w-dev-work-test'
const WORK_NAME = 'ml-onboarding'

interface WorkCase {
  id: WorkCaseId
  message: string
  source: WorkInlineSource
}

function sessionOf(patch: Partial<WorkSession>): WorkSession {
  return {
    id: WORK_ID,
    name: WORK_NAME,
    roleId: 'tutor',
    roleConversationId: 'c-dev-work-test',
    status: 'idle',
    runs: 0,
    createdAt: 1_000,
    lastActiveAt: 1_000,
    runtimeMs: 0,
    systemPrompt: '',
    messages: [],
    execTrace: [],
    ...patch,
  }
}

function buildCase(id: WorkCaseId): WorkCase {
  const now = Date.now()

  if (id === 'running') {
    const session = sessionOf({
      status: 'running',
      runs: 2,
      lastActiveAt: now,
      runningSince: now - 9_000,
      runtimeMs: 12_000,
    })
    const live: WorkInlineRun[] = [
      {
        workId: WORK_ID,
        runId: 'run-dev-work-test',
        ts: now,
        parts: [
          { type: 'thinking', text: 'Reviewing the key points of chapter 1…' },
          {
            type: 'tool',
            id: 'tool-dev-work-test',
            name: 'doc.read',
            args: JSON.stringify({ description: 'Read the current learning goal' }),
            result: '',
            ok: true,
            status: 'done',
          },
        ],
      },
    ]
    return {
      id,
      message: t('This work is running below:'),
      source: { sessions: [session], live },
    }
  }

  if (id === 'done') {
    const session = sessionOf({
      status: 'idle',
      runs: 3,
      lastActiveAt: now,
      runtimeMs: 73_000,
      messages: [
        {
          id: 'm-dev-work-test',
          role: 'assistant',
          ts: now,
          parts: [{ type: 'text', text: 'Done this round: organized "What is overfitting".' }],
        },
      ],
    })
    return {
      id,
      message: t('This work is done below:'),
      source: { sessions: [session], live: [] },
    }
  }

  const session = sessionOf({
    status: 'error',
    runs: 2,
    lastActiveAt: now,
    runtimeMs: 44_000,
    lastIssue: 'Tool failed: doc.write timed out',
  })
  return {
    id,
    message: t('This work hit an error below:'),
    source: { sessions: [session], live: [] },
  }
}

function statusText(id: WorkCaseId): string {
  if (id === 'running') return t('Running')
  if (id === 'done') return t('Done')
  return t('Error')
}

export function DevWorkTestPanel() {
  const [caseId, setCaseId] = useState<WorkCaseId | null>(null)
  const [testSeq, setTestSeq] = useState(0)
  const current = useMemo(
    () => (caseId ? buildCase(caseId) : null),
    // testSeq is only used to force a fixture rebuild: reopening the same state still gets a new runningSince
    [caseId, testSeq],
  )

  const runTest = (): void => {
    const nextIndex = caseId ? (CASE_ORDER.indexOf(caseId) + 1) % CASE_ORDER.length : 0
    setCaseId(CASE_ORDER[nextIndex] ?? 'running')
    setTestSeq((n) => n + 1)
  }

  return (
    <aside className="flex w-[300px] shrink-0 flex-col border-l border-white/[0.07] bg-[#0d1219] lg:w-[340px]">
      <div className="shrink-0 border-b border-white/[0.07] px-3.5 py-3">
        <div className="flex items-start gap-2">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#161d27] text-[#56d4dd]">
            <FlaskConical size={13} />
          </span>
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-[#e6edf3]">{t('Component test')}</div>
            <p className="mt-0.5 text-[10.5px] leading-[1.5] text-[#7d8590]">
              {t('Check that work status blocks embedded in message bodies render correctly.')}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={runTest}
          className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#39c5cf]/30 bg-[#39c5cf]/10 px-3 py-1.5 text-[11.5px] font-medium text-[#7ee7ee] transition hover:border-[#39c5cf]/50 hover:bg-[#39c5cf]/15"
        >
          <Play size={12} />
          {t('Render test')}
        </button>

        <p className="mt-2 text-[10px] leading-[1.5] text-[#58606b]">
          {t('Each click cycles a sample: running → done → error.')}
        </p>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-3.5">
        {!current ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-3 text-center text-[#7d8590]">
            <FlaskConical size={22} className="text-[#39c5cf]/60" />
            <div className="text-[11.5px]">{t('Not rendered yet')}</div>
            <div className="text-[10.5px] leading-[1.6] text-[#58606b]">
              {t('Click “Render test” to embed a work reference in a sample message bubble.')}
            </div>
          </div>
        ) : (
          <div data-dev-work-preview={current.id}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-[#7d8590]">
                {t('Sample message')}
              </span>
              <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#161d27] px-2 py-0.5 text-[10px] text-[#aab4c0]">
                <span
                  className={
                    'h-1.5 w-1.5 rounded-full ' +
                    (current.id === 'running'
                      ? 'animate-pulse bg-[#39c5cf]'
                      : current.id === 'done'
                        ? 'bg-[#3fb950]'
                        : 'bg-[#f85149]')
                  }
                />
                {statusText(current.id)}
              </span>
            </div>

            <div className="rounded-lg border border-white/[0.08] bg-[#151a22] p-3">
              <div className="mb-2 flex items-center gap-1.5 text-[10px] text-[#7d8590]">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#39c5cf]/10 text-[#56d4dd]">
                  T
                </span>
                <span>{t('TutorTurtle')}</span>
              </div>

              <div className="space-y-1.5 text-[12px] leading-[1.65] text-[#c9d1d9]">
                <div className="whitespace-pre-wrap">{current.message}</div>
                <WorkDock
                  source={current.source}
                  actions={{
                    onPause: () => {},
                    onStop: () => {},
                    onStart: () => {},
                    onDelete: () => {},
                  }}
                />
              </div>
            </div>

            <p className="mt-2.5 text-[10px] leading-[1.6] text-[#58606b]">
              {t('This is an in-memory sample; no user data is read or written.')}
            </p>
          </div>
        )}
      </div>
    </aside>
  )
}
