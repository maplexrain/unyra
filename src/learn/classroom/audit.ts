/**
 * Static validation and health check for the classroom course (no frame rendering).
 * Reads the action whitelist and wake-up set uniformly from verbs.ts, and validates sfx
 * sound names.
 */
import { SFX_RECIPES } from './sfx/sfxLibrary'
import { VISUAL_VERB_WHITELIST, WAKING_VERBS } from './verbs'

export interface CourseAudit {
  errors: string[]
  warnings: string[]
  stats: { scenes: number; actions: number; speaks: number; visuals: number }
}

const COURSE_FIELDS = new Set(['courseId', 'title', 'description', 'scenes'])

/**
 * Scan tags out of an html fragment. **Must not be written as `/<[^>]+>/g`**: when an
 * attribute value legitimately contains `>` (e.g.
 * `latex="a^{b}=e^{b\\ln a}\\qquad(a>0)"`), the regex cuts the tag early, so the
 * following `data-hidden` becomes invisible and audit misreports a hidden element as
 * visible. Here we find the real `>` by quote state and skip comments.
 */
function scanTags(html: string): string[] {
  const out: string[] = []
  let i = 0
  while (i < html.length) {
    const start = html.indexOf('<', i)
    if (start < 0) break
    if (html.startsWith('<!--', start)) {
      const end = html.indexOf('-->', start + 4)
      if (end < 0) break
      i = end + 3
      continue
    }
    let quote: string | null = null
    let j = start + 1
    for (; j < html.length; j++) {
      const ch = html[j]
      if (quote) {
        if (ch === quote) quote = null
        continue
      }
      if (ch === '"' || ch === "'") quote = ch
      else if (ch === '>') break
    }
    if (j >= html.length) break
    out.push(html.slice(start, j + 1))
    i = j + 1
  }
  return out
}

/** Scan element ids and whether data-hidden is declared out of an html fragment (no DOMParser on the host side; tag scan instead) */
function scanElements(html: string): Map<string, { hidden: boolean }> {
  const out = new Map<string, { hidden: boolean }>()
  const idRe = /\bid\s*=\s*(?:"([^"]+)"|'([^']+)')/i
  for (const tag of scanTags(html)) {
    const m = tag.match(idRe)
    if (!m) continue
    const id = (m[1] ?? m[2] ?? '').trim()
    if (id) out.set(id, { hidden: /data-hidden/i.test(tag) })
  }
  return out
}

function checkSfxName(sfx: unknown, where: string, warnings: string[]): void {
  if (typeof sfx !== 'string' || !sfx.trim() || sfx === 'none') return
  if (!SFX_RECIPES[sfx.trim()]) {
    warnings.push(`${where} sfx name "${sfx}" is not in the built-in sound library — see api.classroom.sounds()`)
  }
}

/** Validate a full course: structure, verb whitelist, target matching, subtitle discipline, data-hidden semantics, sound names */
export function auditCourse(course: unknown): CourseAudit {
  const errors: string[] = []
  const warnings: string[] = []
  const stats = { scenes: 0, actions: 0, speaks: 0, visuals: 0 }

  if (!course || typeof course !== 'object' || Array.isArray(course)) {
    return {
      errors: ['course must be an object ({ courseId?, title?, scenes: [...] }); call api.classroom.schema() for the full contract'],
      warnings,
      stats,
    }
  }
  const c = course as Record<string, unknown>
  if (!Array.isArray(c.scenes)) {
    return {
      errors: [
        'course.scenes is missing or not an array — scene sequence is in scenes, action list in each scene\'s actions field (not beats); call api.classroom.schema() for the contract',
      ],
      warnings,
      stats,
    }
  }
  for (const k of Object.keys(c)) {
    if (!COURSE_FIELDS.has(k)) {
      warnings.push('course.' + k + ' is not a contract field and will be ignored (valid: courseId / title / description / scenes)')
    }
  }
  if (c.scenes.length === 0) errors.push('course.scenes is an empty array — at least one scene is required')

  c.scenes.forEach((raw, si) => {
    stats.scenes++
    const at = 'scenes[' + si + ']'
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(at + ' is not an object')
      return
    }
    const s = raw as Record<string, unknown>
    const sid = typeof s.id === 'string' && s.id.trim() ? s.id.trim() : at
    const where = at + ' (' + sid + ')'
    if (typeof s.id !== 'string' || !s.id.trim()) errors.push(where + '.id missing — every scene needs a unique id')
    if (typeof s.title !== 'string' || !s.title.trim()) errors.push(where + '.title missing — scene name is used for timeline segments')
    if (typeof s.html !== 'string' || !s.html.trim()) {
      errors.push(where + '.html missing — scene content is an H5 fragment (1920x1080 coordinates; controlled elements need unique ids)')
    } else if (/<script[\s\S]*<\/script\s*>/i.test(s.html) || /\son[a-z]+\s*=/i.test(s.html)) {
      errors.push(where + '.html contains <script> or on* inline handlers — classroom canvas disables scripts and does not support click-to-continue interaction')
    }
    checkSfxName(s.sfx, where + '.sfx', warnings)

    if (!Array.isArray(s.actions)) {
      errors.push(where + '.actions missing or not an array — the action list field is actions, not beats; call api.classroom.schema() for the contract')
      return
    }
    const elements = typeof s.html === 'string' ? scanElements(s.html) : new Map<string, { hidden: boolean }>()
    let speaks = 0
    let visuals = 0
    const woken = new Set<string>()

    s.actions.forEach((rawA, ai) => {
      stats.actions++
      const at2 = where + '.actions[' + ai + ']'
      if (!rawA || typeof rawA !== 'object' || Array.isArray(rawA)) {
        errors.push(at2 + ' is not an object')
        return
      }
      const a = rawA as Record<string, unknown>
      // Sounds may hang on any action's params (not just visual); run one health check over all of them first
      const anyParams = a.params && typeof a.params === 'object' ? (a.params as Record<string, unknown>) : null
      if (anyParams?.sfx !== undefined) checkSfxName(anyParams.sfx, at2 + '.params.sfx', warnings)
      switch (a.type) {
        case 'speak': {
          speaks++
          stats.speaks++
          const text = typeof a.text === 'string' ? a.text : ''
          if (!text.trim()) {
            errors.push(at2 + '.text missing — speak text is the single source for speech and subtitles')
          } else {
            if (/[。.]/.test(text)) {
              warnings.push(at2 + '.text contains a period (. or 。) — never use periods in narration; split with commas, exclamation marks, or spaces')
            }
            const len = text.replace(/\s/g, '').length
            if (len > 20) warnings.push(at2 + '.text has ' + len + ' chars — use 8-16 chars per line (max 20); split shorter')
          }
          if (typeof a.subtitle === 'string' && a.subtitle.trim() && a.subtitle !== text) {
            warnings.push(at2 + '.subtitle will be ignored — subtitles and speech share text; do not add subtitle')
          }
          break
        }
        case 'visual': {
          visuals++
          stats.visuals++
          const verb = typeof a.verb === 'string' ? a.verb.trim() : ''
          if (!VISUAL_VERB_WHITELIST.has(verb)) {
            errors.push(
              at2 + '.verb "' + (verb || '(empty)') + '" is not in the action.verb whitelist — see api.classroom.verbs(); do not copy data-anim names blindly',
            )
          }
          const target = typeof a.target === 'string' ? a.target.replace(/^#/, '').trim() : ''
          if (!target) {
            errors.push(at2 + '.target missing — provide the target element id (without #)')
          } else if (elements.size > 0 && !elements.has(target)) {
            errors.push(at2 + '.target "' + target + '" has no matching id in ' + where + ' html — controlled elements need a unique id attribute')
          }
          if (verb === 'appear' && target && elements.get(target)?.hidden === false) {
            warnings.push(at2 + ' uses appear on "' + target + '" but the element lacks data-hidden — it is visible initially, so appear has no visible effect')
          }
          const params = a.params && typeof a.params === 'object' ? (a.params as Record<string, unknown>) : null
          if (params?.sfx !== undefined) {
            checkSfxName(params.sfx, at2 + '.params.sfx', warnings)
          }
          if (WAKING_VERBS.has(verb) && target) woken.add(target)
          break
        }
        case 'wait': {
          const d = a.duration
          if (typeof d !== 'number' || !Number.isFinite(d) || d <= 0) errors.push(at2 + '.duration must be positive (ms)')
          break
        }
        case 'checkpoint':
          // Legacy courseware compatibility: the player skips it, but new courseware should no longer generate it
          warnings.push(at2 + ' checkpoint is deprecated — classroom plays continuously without pausing for clicks; remove this action')
          break
        default:
          errors.push(at2 + '.type "' + String(a.type) + '" unrecognized — only speak / visual / wait')
      }
    })

    if (speaks > 0 && visuals === 0) {
      warnings.push(where + ' has narration but no visual effects — narration should not sit on a static screen; pair almost every speak with 1-2 visuals')
    }

    for (const [id, el] of elements) {
      if (el.hidden && !woken.has(id)) {
        warnings.push(where + ' "' + id + '" declares data-hidden but is never woken during the lesson — it stays invisible; add a waking verb or remove data-hidden')
      }
    }
  })

  return { errors, warnings, stats }
}

