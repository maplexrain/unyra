import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
import './index.css'
import App from './App.tsx'
import BootError from './components/BootError'
import ExamWindow from './components/exam/ExamWindow'
import DevConsoleWindow from './components/developer/DevConsoleWindow'
import ScreenshotApp from './components/tools/ScreenshotApp'
import PinWindowApp from './components/tools/PinWindowApp'
import { bootApp } from './lib/boot'
import { applyAnnotationTipVars } from './lib/annotation/tipVars'
import { loadUiLocale } from './lib/uiLocale'
import { reportStartupMarks, startupMark } from './lib/startupTrace'
import { allProviderBaseUrls } from './ai/settings'
import { syncProxyHosts } from './ai/http'
import { installMobileChatBridge } from './learn/mobileChat/bridge'

/**
 * Startup: read the user, session, and current user's data into memory first, then render the first
 * frame.
 *
 * Data lives on disk (see lib/boot.ts); this step is async. If it were filled in after render, the
 * first frame would flash empty before content appears. Appearance (light/dark) is also applied in
 * bootApp.
 */
startupMark('r:module-eval')

/** Annotation tooltip geometry / font size are maintained only in shared/annotationTipDefs; turned into CSS variables at startup */
applyAnnotationTipVars()

const root = createRoot(document.getElementById('root')!)

/**
 * Disable dragging site-wide: nothing may be dragged by default (dragged text/images leave a
 * semi-transparent ghost, and dragging often conflicts with clicks). Three exceptions: the **document
 * browsing area** and the **AI conversation list** (selected text and images there are things users may
 * drag elsewhere), plus **elements explicitly marked `draggable="true"`** — those are drag sources the
 * app itself registered (explorer rows dragged to the tab bar / chat input, see explorer and
 * lib/chipSyntax). Browser-native img/a default drags don't carry this attribute and stay blocked.
 * The selection-disable range is in index.css.
 *
 * Attached at capture phase: no component needs to handle dragstart itself.
 */
document.addEventListener(
  'dragstart',
  (e) => {
    const el = e.target instanceof Element ? e.target : null
    if (el?.closest('[draggable="true"], .note-preview, .moji-selectable')) return
    e.preventDefault()
  },
  true,
)

/**
 * The exam window is a **second BrowserWindow** loading the same render artifact, split by this argument
 * (see the exam window section of electron/main.ts). It bootApp once too: appearance (theme, font size)
 * must match the main window, otherwise the user switches from a dark main window into a glaring exam
 * window.
 *
 * Data is not on this side: the window at index 1 writes nothing; answers are all sent back to the main
 * window through examGuest (see learn/useExamBridge). So this side needn't read study data — it only
 * needs to 'look the same and send/receive messages'.
 */
const params = new URLSearchParams(location.search)
const inExamWindow = params.get('examWindow') === '1'
/** Developer console window (see electron/app/devConsoleWindow): main-process + main-window renderer logs */
const inDevConsole = params.get('devConsole') === '1'
/** System fullscreen screenshot window (see electron/app/screenshotWindow) */
const inScreenshotWindow = params.get('screenshotWindow') === '1'
/** System standalone always-on-top pin window (see electron/app/pinWindow) */
const pinWindowId = params.get('pinWindow')

/** The dev console doesn't bootApp: no user data read, no plugins loaded; it only subscribes to the main process's log buffer */
if (inDevConsole) {
  // The console is fixed to dark; components like WorkInline in the preview consume semantic colors, so set the root theme to dark before rendering
  document.documentElement.dataset.theme = 'dark'
  // Read only the global language preference: the console doesn't read user data, but its title and empty-state copy should match the main window's language
  void loadUiLocale().then(() => {
    root.render(
      <StrictMode>
        <DevConsoleWindow />
      </StrictMode>,
    )
  })
} else {
  startupMark('r:boot-start')
  bootApp()
    .then((boot) => {
      startupMark('r:boot-done')
      if (inExamWindow) {
        root.render(
          <StrictMode>
            <ExamWindow />
          </StrictMode>,
        )
        return
      }
      if (inScreenshotWindow) {
        root.render(
          <StrictMode>
            <ScreenshotApp />
          </StrictMode>,
        )
        return
      }
      if (pinWindowId) {
        root.render(
          <StrictMode>
            <PinWindowApp pinId={pinWindowId} />
          </StrictMode>,
        )
        return
      }
      // Provider hosts are synced to the main process: llm-proxy only allowlists hosts in the allowlist,
      // A one-step-late list makes startup-time requests (e.g. fetching the model list) get 403.
      // The current user's config is already loaded at this point, so compute with it directly.
      void syncProxyHosts(allProviderBaseUrls())

      // LAN mobile app chat bridge: answer list / thread / send requests from the live Agent runtime.
      installMobileChatBridge()

      root.render(
        <StrictMode>
          <App boot={boot} />
        </StrictMode>,
      )
      startupMark('r:render-called')
      reportStartupMarks()
    })
    .catch((err: unknown) => {
      console.error('[boot] Startup failed:', err)
      root.render(<BootError error={err} />)
    })
}
