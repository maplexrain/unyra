// oxlint-disable react/only-export-components -- dev-only fixture: it is bundled once by esbuild in the probe, with no hot reload
/**
 * Fixture entry for the topbar alignment probe (dev-only, not included in any build artifact).
 *
 * It renders the three topbar entries with the real components, then hands them to
 * scripts/topbar-align.mjs to measure each text position in Electron. Why not hand-copy markup: a
 * hand-written copy drifts from the component; here the rendered elements are the actual
 * components/learn/*Button.tsx, so any measured difference is real.
 */
import { createRoot } from 'react-dom/client'

import CheckinButton, { type CheckinCalendarDay } from '../src/components/learn/CheckinButton'
import PomodoroButton from '../src/components/learn/PomodoroButton'
import ReadingButton from '../src/components/learn/ReadingButton'

const days: CheckinCalendarDay[] = Array.from({ length: 28 }, (_, i) => ({
  day: '2026-09-' + String(i + 1).padStart(2, '0'),
  label: i + 1,
  state: i % 7 === 3 ? 'passed' : i % 5 === 2 ? 'failed' : 'none',
  ...(i === 27 ? { today: true } : {}),
}))

function Fixture() {
  return (
    <div className="flex min-h-screen flex-col gap-6 bg-paper p-4">
      <div className="flex items-center gap-1.5" data-row="运行中">
        <PomodoroButton
          running={{ phase: 'focus', index: 1, groups: 3, focusMinutes: 25 }}
          remainingMs={988_000}
          phaseMs={1_500_000}
          focusMinutes={25}
          groups={3}
          onFocusMinutes={() => {}}
          onGroups={() => {}}
          onStart={() => {}}
          onStop={() => {}}
        />
        <ReadingButton todayMs={1_895_000} nodes={[]} week={[]} weekMinutes={0} onOpenNode={() => {}} />
        <CheckinButton
          done
          chancesLeft={2}
          blocked={null}
          calendar={days}
          monthLabel="2026 年 9 月"
          todayWeekday={6}
          onCheckin={() => {}}
        />
      </div>
      <div className="flex items-center gap-1.5" data-row="休息中">
        <PomodoroButton
          running={{ phase: 'rest', index: 1, groups: 3, focusMinutes: 25 }}
          remainingMs={62_000}
          phaseMs={300_000}
          focusMinutes={25}
          groups={3}
          onFocusMinutes={() => {}}
          onGroups={() => {}}
          onStart={() => {}}
          onStop={() => {}}
        />
        <ReadingButton todayMs={0} nodes={[]} week={[]} weekMinutes={0} onOpenNode={() => {}} />
        <CheckinButton
          done={false}
          chancesLeft={3}
          blocked={null}
          calendar={days}
          monthLabel="2026 年 9 月"
          todayWeekday={6}
          onCheckin={() => {}}
        />
      </div>
    </div>
  )
}

const el = document.getElementById('root')
if (el) createRoot(el).render(<Fixture />)
