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
    warnings.push(`${where} 的音效名 "${sfx}" 不在内置音效库——可用清单查 api.classroom.sounds()`)
  }
}

/** Validate a full course: structure, verb whitelist, target matching, subtitle discipline, data-hidden semantics, sound names */
export function auditCourse(course: unknown): CourseAudit {
  const errors: string[] = []
  const warnings: string[] = []
  const stats = { scenes: 0, actions: 0, speaks: 0, visuals: 0 }

  if (!course || typeof course !== 'object' || Array.isArray(course)) {
    return {
      errors: ['course 必须是对象（{ courseId?, title?, scenes: [...] }），完整契约先调 api.classroom.schema()'],
      warnings,
      stats,
    }
  }
  const c = course as Record<string, unknown>
  if (!Array.isArray(c.scenes)) {
    return {
      errors: [
        'course.scenes 缺失或不是数组——画面序列挂在 scenes 上，动作列表挂在每个 scene 的 actions 字段（不是 beats）；契约先调 api.classroom.schema()',
      ],
      warnings,
      stats,
    }
  }
  for (const k of Object.keys(c)) {
    if (!COURSE_FIELDS.has(k)) {
      warnings.push('course.' + k + ' 不是契约字段，会被忽略（合法：courseId / title / description / scenes）')
    }
  }
  if (c.scenes.length === 0) errors.push('course.scenes 是空数组——至少要有一个画面')

  c.scenes.forEach((raw, si) => {
    stats.scenes++
    const at = 'scenes[' + si + ']'
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(at + ' 不是对象')
      return
    }
    const s = raw as Record<string, unknown>
    const sid = typeof s.id === 'string' && s.id.trim() ? s.id.trim() : at
    const where = at + '（' + sid + '）'
    if (typeof s.id !== 'string' || !s.id.trim()) errors.push(where + '.id 缺失——每个画面要有唯一 id')
    if (typeof s.title !== 'string' || !s.title.trim()) errors.push(where + '.title 缺失——画面名用于时间轴分段')
    if (typeof s.html !== 'string' || !s.html.trim()) {
      errors.push(where + '.html 缺失——画面内容是 H5 片段（1920×1080 坐标系，受控元素带唯一 id）')
    } else if (/<script[\s\S]*<\/script\s*>/i.test(s.html) || /\son[a-z]+\s*=/i.test(s.html)) {
      errors.push(where + '.html 含 <script> 或 on* 内联事件——课堂画布禁用脚本，也不支持任何需要点击才能继续的互动')
    }
    checkSfxName(s.sfx, where + '.sfx', warnings)

    if (!Array.isArray(s.actions)) {
      errors.push(where + '.actions 缺失或不是数组——动作列表字段名是 actions，不是 beats；契约先调 api.classroom.schema()')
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
        errors.push(at2 + ' 不是对象')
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
            errors.push(at2 + '.text 缺失——speak 的 text 是朗读与字幕唯一源')
          } else {
            if (/[。.]/.test(text)) {
              warnings.push(at2 + '.text 含句号（。或 .）——讲解词严禁句号，用逗号、感叹号或空格断句')
            }
            const len = text.replace(/\s/g, '').length
            if (len > 20) warnings.push(at2 + '.text 共 ' + len + ' 字——每句 8-16 字（上限 20），拆短或分段')
          }
          if (typeof a.subtitle === 'string' && a.subtitle.trim() && a.subtitle !== text) {
            warnings.push(at2 + '.subtitle 会被忽略——字幕与朗读共用 text，不要另写 subtitle')
          }
          break
        }
        case 'visual': {
          visuals++
          stats.visuals++
          const verb = typeof a.verb === 'string' ? a.verb.trim() : ''
          if (!VISUAL_VERB_WHITELIST.has(verb)) {
            errors.push(
              at2 + '.verb "' + (verb || '(空)') + '" 不在 action.verb 白名单——时间轴动词逐条见 api.classroom.verbs()；data-anim 的动效名不能想当然照搬',
            )
          }
          const target = typeof a.target === 'string' ? a.target.replace(/^#/, '').trim() : ''
          if (!target) {
            errors.push(at2 + '.target 缺失——要给目标元素的 id（不带 #）')
          } else if (elements.size > 0 && !elements.has(target)) {
            errors.push(at2 + '.target "' + target + '" 在 ' + where + ' 的 html 里找不到对应 id——受控元素必须有唯一 id 属性')
          }
          if (verb === 'appear' && target && elements.get(target)?.hidden === false) {
            warnings.push(at2 + ' 对 "' + target + '" 用 appear 但元素没声明 data-hidden——它一开始就可见，appear 看不出效果')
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
          if (typeof d !== 'number' || !Number.isFinite(d) || d <= 0) errors.push(at2 + '.duration 要是正数（毫秒）')
          break
        }
        case 'checkpoint':
          // Legacy courseware compatibility: the player skips it, but new courseware should no longer generate it
          warnings.push(at2 + ' 的 checkpoint 已废弃——课堂是连续播放，不再暂停等待点击，请删掉这个动作')
          break
        default:
          errors.push(at2 + '.type "' + String(a.type) + '" 不认识——只有 speak / visual / wait 三类')
      }
    })

    if (speaks > 0 && visuals === 0) {
      warnings.push(where + ' 有讲解但没有任何 visual 动效——讲解不能静止画面，几乎每句 speak 都配 1-2 个 visual')
    }

    for (const [id, el] of elements) {
      if (el.hidden && !woken.has(id)) {
        warnings.push(where + ' 的 "' + id + '" 声明了 data-hidden 但全剧从未被唤醒——会一直看不见，安排唤醒动词或删掉 data-hidden')
      }
    }
  })

  return { errors, warnings, stats }
}

