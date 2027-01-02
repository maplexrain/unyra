/**
 * Carousel stage for the fixed app pages: Settings / Agents (the Glossary page used to live here
 * too, but definitions now open as a topology-style window from the group chat toolbar).
 *
 * Why a stage: those three are one kind of page ("app pages" — top-bar entries, not document
 * tabs), but they were three unrelated layers: the agents page a keep-alive div, settings
 * mounted only while active, glossary drawn inline in the body switch. Moving among them was a
 * one-frame cut. One shared viewport lets the switch read like a carousel: the outgoing page
 * leaves toward the side the incoming one comes from, both flat and full width, so the pair
 * moves as one push instead of two cross-fades.
 *
 * Only app-page → app-page switches animate. Entering from / leaving to a document tab keeps
 * the instant swap: there is no second page of the same kind to move with, and a lone slide
 * over the document body reads as a wipe across empty paper.
 *
 * The side-pane split borrows this stage's geometry for its chat column (chat left, document
 * right); sliding a column there would tear the two apart, so the transition is off while split.
 */
import { useEffect, useState, type ReactNode } from 'react'
import type { AppPageKind } from './AppPageEntries'

/** Order of the fixed entries in the top bar; the slide direction follows it (left → right). */
export const APP_PAGE_ORDER: readonly AppPageKind[] = ['settings', 'agentTeam', 'knowledge']

/** Keep in sync with the animation duration of `.moji-app-page-*` (styles/app-page.css). */
export const APP_PAGE_SLIDE_MS = 300

export interface AppPageSlide {
  from: AppPageKind
  to: AppPageKind
  /** 1 = the incoming page comes from the right (moving down APP_PAGE_ORDER), -1 = from the left */
  dir: 1 | -1
}

/** Direction of a switch: the page further right in the top bar always travels in from the right. */
export function appPageSlideBetween(from: AppPageKind, to: AppPageKind): AppPageSlide {
  const dir: 1 | -1 = APP_PAGE_ORDER.indexOf(to) > APP_PAGE_ORDER.indexOf(from) ? 1 : -1
  return { from, to, dir }
}

/** Animation class for one page inside a running slide; empty when it is not part of it. */
export function appPagePanelAnim(kind: AppPageKind, slide: AppPageSlide | null): string {
  if (!slide) return ''
  if (kind === slide.to) return slide.dir > 0 ? 'moji-app-page-in-right' : 'moji-app-page-in-left'
  if (kind === slide.from) return slide.dir > 0 ? 'moji-app-page-out-left' : 'moji-app-page-out-right'
  return ''
}

export interface AppPageStageProps {
  /** Which fixed app page is active; null while a document tab is active */
  active: AppPageKind | null
  /** Tab id behind `active`: the exiting page keeps drawing the tab it had when the switch began */
  activeTabId: string | null
  /** Side-pane split shows the chat column beside a document — geometry, not carousel: no slide */
  split: boolean
  /** Which app pages currently have an open tab (a closed page draws nothing) */
  present: Record<AppPageKind, boolean>
  /** Draw one page; `shownTabId` lags during the exit so the outgoing page keeps its own content */
  render: (kind: AppPageKind, shownTabId: string | null) => ReactNode
}

export function AppPageStage({ active, activeTabId, split, present, render }: AppPageStageProps) {
  /** The page the stage has settled on: `active` normally, the previous one while its exit runs */
  const [settled, setSettled] = useState<AppPageKind | null>(active)
  /** The slide being drawn: kept for its whole duration, since the outgoing page must stay mounted */
  const [running, setRunning] = useState<AppPageSlide | null>(null)
  /** Last tab id seen per page: the exit must keep drawing the outgoing page's own tab, not the new one */
  const [tabIds, setTabIds] = useState<Partial<Record<AppPageKind, string | null>>>({})

  /*
   * The switch is drawn from this very render's props. Waiting for an effect would commit one
   * frame with the outgoing page already unmounted and paint it, so the slide would start from
   * blank paper; the effect below only makes the slide survive until its timer fires.
   */
  const pending =
    settled && active && settled !== active && !split ? appPageSlideBetween(settled, active) : null
  const slide = split ? null : (pending ?? running)

  useEffect(() => {
    if (!settled || !active || settled === active || split) return
    setSettled(active)
    setRunning(appPageSlideBetween(settled, active))
  }, [settled, active, split])

  useEffect(() => {
    if (!running) return
    const timer = window.setTimeout(() => setRunning(null), APP_PAGE_SLIDE_MS + 40)
    return () => window.clearTimeout(timer)
  }, [running])

  useEffect(() => {
    if (!active) return
    setTabIds((prev) => (prev[active] === activeTabId ? prev : { ...prev, [active]: activeTabId }))
  }, [active, activeTabId])

  /** Still on screen: the active page, plus the outgoing one for the length of the slide */
  const live = (kind: AppPageKind): boolean => active === kind || slide?.from === kind
  const shownTabId = (kind: AppPageKind): string | null =>
    kind === active ? activeTabId : (tabIds[kind] ?? null)

  const panel = (kind: AppPageKind, node: ReactNode) => (
    <div
      key={kind}
      data-app-page={kind}
      data-app-page-idle={live(kind) ? undefined : ''}
      aria-hidden={live(kind) ? undefined : true}
      className={'moji-app-page ' + appPagePanelAnim(kind, slide)}
    >
      {node}
    </div>
  )

  return (
    <div data-app-page-stage="" className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {/*
        The agents page stays mounted for as long as its tab is open (running chats, drafts,
        scroll): it is drawn even when idle and only taken out of paint, never unmounted.
      */}
      {present.agentTeam ? panel('agentTeam', render('agentTeam', shownTabId('agentTeam'))) : null}
      {present.settings && live('settings')
        ? panel('settings', render('settings', shownTabId('settings')))
        : null}
      {present.knowledge && live('knowledge')
        ? panel('knowledge', render('knowledge', null))
        : null}
    </div>
  )
}