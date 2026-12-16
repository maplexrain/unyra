/**
 * Classroom compiler-level validation, tolerance, and self-healing layer.
 */
import type { LessonAction, LessonCourse, LessonScene, VisualAction } from './types'
import { expandClassroomComponents } from './components'
import { WAKING_VERBS } from './verbs'

/** Clean plain spoken text (strip Markdown markers, LaTeX $ marks, action prompts, forbidden periods, etc.) */
export function sanitizeTtsText(text: string): string {
  return text
    .replace(/\$([^$]+)\$/g, '$1') // Take formula content as plain text for pronunciation
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // Markdown link: keep title only
    .replace(/\[([^\]]+)\]/g, '') // Strip bare bracket directives
    .replace(/[*#_`~]/g, '') // Strip Markdown format characters
    .replace(/（[^）]*）|\([^)]*\)/g, '') // Strip Chinese/English parenthesized action prompts
    .replace(/[。.]/g, '') // Periods are forbidden
    .replace(/\s+/g, ' ')
    .trim()
}

/** Clean and self-heal a single scene */
export function sanitizeScene(scene: LessonScene): LessonScene {
  if (typeof DOMParser === 'undefined') {
    return scene
  }

  const expandedHtml = expandClassroomComponents(scene.html)
  const parser = new DOMParser()
  const doc = parser.parseFromString(`<div>${expandedHtml}</div>`, 'text/html')
  const root = doc.body.firstElementChild as HTMLElement | null
  if (!root) {
    return scene
  }

  // 1. Safe filter: strip all <script> tags and on* inline event attributes
  root.querySelectorAll('script').forEach((s) => s.remove())
  root.querySelectorAll('*').forEach((el) => {
    Array.from(el.attributes).forEach((attr) => {
      if (attr.name.toLowerCase().startsWith('on')) {
        el.removeAttribute(attr.name)
      }
    })
  })

  // 2. Collect all legal DOM ids
  const validIds = new Set<string>()
  root.querySelectorAll('[id]').forEach((el) => {
    if (el.id) validIds.add(el.id)
  })

  // 3. Action cleaning: filter dangling targets, clean TTS spoken purity
  const appearedIds = new Set<string>()
  const cleanActions: LessonAction[] = []

  for (const action of scene.actions) {
    if (action.type === 'visual') {
      const cleanTarget = action.target.replace(/^#/, '')
      // Target element must exist in the current scene's DOM tree
      if (!validIds.has(cleanTarget)) {
        continue
      }
      if (WAKING_VERBS.has(action.verb)) {
        appearedIds.add(cleanTarget)
      }
      cleanActions.push({
        ...action,
        target: cleanTarget,
      } as VisualAction)
    } else if (action.type === 'speak') {
      const cleanTtsText = sanitizeTtsText(action.text)

      if (cleanTtsText.length > 0) {
        cleanActions.push({
          ...action,
          subtitle: cleanTtsText,
          text: cleanTtsText,
        })
      }
    } else {
      cleanActions.push(action)
    }
  }

  // 4. Dead-element self-healing: if an element declares data-hidden but is never woken by appear/drawSvg in the whole course, remove the hidden flag automatically, avoiding a deadlocked hidden state
  root.querySelectorAll('[data-hidden]').forEach((el) => {
    if (!el.id || !appearedIds.has(el.id)) {
      el.removeAttribute('data-hidden')
    }
  })

  return {
    ...scene,
    html: root.innerHTML,
    actions: cleanActions,
  }
}

/** Clean a full classroom config */
export function sanitizeCourse(course: LessonCourse): LessonCourse {
  return {
    ...course,
    scenes: (course.scenes || []).map(sanitizeScene),
  }
}
