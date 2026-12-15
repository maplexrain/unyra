/**
 * execute sandbox: classroom.* api implementation
 *
 * Query the course structure contract (schema), timeline verb whitelist (verbs), available
 * components and animations (components / animations), real-time synthesized sound library
 * (sounds), and static deck check (check); also supports dynamic creation and registration
 * of new components and animations (registerComponent / registerAnimation).
 */
import {
  listClassroomComponents,
  listClassroomAnimations,
  registerClassroomComponent,
  registerClassroomAnimation,
  registerClassroomSound,
  unregisterClassroomComponent,
  unregisterClassroomAnimation,
  unregisterClassroomSound,
  type ClassroomComponentDef,
  type ClassroomAnimationDef,
} from '../../../learn/classroom/registry'
import { classroomSchemaPayload } from '../../../learn/classroom/contract'
import { verbCatalog } from '../../../learn/classroom/verbs'
import { auditCourse } from '../../../learn/classroom/audit'
import { parseLessonXml, serializeLessonXml } from '../../../learn/classroom/xml'
import { listSfx, type SfxCategory, type SfxMeta } from '../../../learn/classroom/sfx/sfxLibrary'
import type { LessonCourse } from '../../../learn/classroom/types'
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import type { SandboxCall, SandboxOptions } from '../types'

const VALID_SFX_CATEGORIES = new Set<SfxCategory>(['transition', 'accent', 'rhythm', 'feedback'])

/** Placeholder left by the new-component template: unnamed, description still template wording; it should not enter the agent's selection list. */
function isPlaceholderComponent(component: ClassroomComponentDef): boolean {
  return (
    component.name.trim() === '未命名课堂组件' ||
    (component.tag.startsWith('ui-new-') && component.description.includes('直接编辑这个 TSX 文件'))
  )
}

export function installClassroom(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  // 1. course structure contract (must read before writing a deck)
  wrapApi(api, 'classroom.schema', (): { ok: true; schema: Record<string, unknown> } => {
    return { ok: true, schema: classroomSchemaPayload() }
  }, log)

  // 2. action.verb timeline verb whitelist (a separate table from data-anim)
  wrapApi(api, 'classroom.verbs', (): Record<string, unknown> => {
    const catalog = verbCatalog()
    return {
      ok: true,
      ...catalog,
      note: 'state = 时间轴状态动词（可逆、seek 可重现）；anime = 走 anime.js 通道的动画动词。data-anim 是另一套幕挂载入场表：api.classroom.animations()',
    }
  }, log)

  // 3. Query available components
  wrapApi(
    api,
    'classroom.components',
    (args): Record<string, unknown> => {
      const o = asRecord(args[0])
      const source = o.source === 'builtin' || o.source === 'external' ? o.source : undefined
      const query = typeof o.query === 'string' ? o.query : undefined
      const tag = typeof o.tag === 'string' ? o.tag.trim().toLowerCase() : ''
      /*
       * By default only selection fields are returned: one full example can be a thousand
       * characters, and loading 31 concurrently would directly fill execute's 32k receipt (real
       * case truncated at 32112 characters). After selecting a component, fetch the example with
       * { tag: 'ui-xxx' } or { detail: true }.
       */
      const detail = o.detail === true || Boolean(tag)
      const components = listClassroomComponents({ source, query })
        .filter((component) => !isPlaceholderComponent(component))
        .filter((component) => !tag || component.tag.toLowerCase() === tag)
        .map((component) => {
          const safe = { ...component } as Record<string, unknown>
          delete safe.component
          if (!detail) {
            delete safe.example
            delete safe.defaultProps
          }
          return safe
        })
      return {
        ok: true,
        components,
        detail,
        ...(detail
          ? {}
          : { note: '默认只回 tag / name / description / category；选中后传 { tag } 取该组件完整 example 与 defaultProps。' }),
      }
    },
    log,
  )

  // 4. Query available animations (data-anim entrance table, not the action.verb whitelist)
  wrapApi(
    api,
    'classroom.animations',
    (args): { ok: true; animations: ClassroomAnimationDef[] } => {
      const o = asRecord(args[0])
      const source = o.source === 'builtin' || o.source === 'external' ? o.source : undefined
      const query = typeof o.query === 'string' ? o.query : undefined
      const animations = listClassroomAnimations({ source, query })
      return { ok: true, animations }
    },
    log,
  )

  // 5. Query available sound library (WebAudio real-time synthesis)
  wrapApi(
    api,
    'classroom.sounds',
    (args): { ok: true; sounds: SfxMeta[]; tip: string } => {
      const o = asRecord(args[0])
      const category =
        typeof o.category === 'string' && VALID_SFX_CATEGORIES.has(o.category as SfxCategory)
          ? (o.category as SfxCategory)
          : undefined
      const query = typeof o.query === 'string' ? o.query : undefined
      const sounds = listSfx({ category, query })
      return {
        ok: true,
        sounds,
        tip: '音效是标点不是背景墙：一幕只给 1~3 个戏剧节点配 params.sfx（或 scene.sfx）；countUp/typewriter/stamp/tada 已自带音效（传 none 可静音）。课堂连续播放，没有 checkpoint',
      }
    },
    log,
  )

  // 6. Register a new teaching component
  wrapApi(
    api,
    'classroom.registerComponent',
    async (args) => {
      const o = asRecord(args[0])
      const tag = typeof o.tag === 'string' ? o.tag : ''
      const name = typeof o.name === 'string' ? o.name : tag
      const description = typeof o.description === 'string' ? o.description : ''
      const category = (o.category as ClassroomComponentDef['category']) || 'custom'
      const defaultProps =
        typeof o.defaultProps === 'object' && o.defaultProps !== null
          ? (o.defaultProps as Record<string, string>)
          : undefined
      const example = typeof o.example === 'string' ? o.example : undefined
      const source = typeof o.source === 'string' ? o.source : undefined

      if (!tag) {
        return { ok: false, message: '必须指定组件标签名 tag，如 ui-experiment' }
      }
      return registerClassroomComponent({
        tag,
        name,
        description,
        category,
        defaultProps,
        example,
        source,
      })
    },
    log,
  )

  // 7. Register a new animation
  wrapApi(
    api,
    'classroom.registerAnimation',
    async (args) => {
      const o = asRecord(args[0])
      const verb = typeof o.verb === 'string' ? o.verb : ''
      const name = typeof o.name === 'string' ? o.name : verb
      const description = typeof o.description === 'string' ? o.description : ''
      const keyframes =
        typeof o.keyframes === 'object' && o.keyframes !== null
          ? (o.keyframes as Record<string, unknown> | Array<Record<string, unknown>>)
          : undefined
      const duration = typeof o.duration === 'number' ? o.duration : undefined
      const easing = typeof o.easing === 'string' ? o.easing : undefined
      const example = typeof o.example === 'string' ? o.example : undefined
      const recommendedSfx = typeof o.recommendedSfx === 'string' ? o.recommendedSfx : undefined
      const source = typeof o.source === 'string' ? o.source : undefined

      if (!verb) {
        return { ok: false, message: '必须指定动效动作名 verb，如 spiralZoom' }
      }
      return registerClassroomAnimation({
        verb,
        name,
        description,
        keyframes,
        duration,
        easing,
        recommendedSfx,
        example,
        source,
      })
    },
    log,
  )

  // 8. Register a new sound (external TSX file: doc-design/classroom-sound--<name>.tsx)
  wrapApi(
    api,
    'classroom.registerSound',
    async (args) => {
      const o = asRecord(args[0])
      const name = typeof o.name === 'string' ? o.name : ''
      const label = typeof o.label === 'string' ? o.label : name
      const description = typeof o.description === 'string' ? o.description : ''
      const category =
        typeof o.category === 'string' && VALID_SFX_CATEGORIES.has(o.category as SfxCategory)
          ? (o.category as SfxCategory)
          : undefined
      const source = typeof o.source === 'string' ? o.source : undefined
      if (!name) return { ok: false, message: '必须指定音效名 name，如 wood-chime' }
      return registerClassroomSound({
        name,
        label,
        description,
        category,
        mood: typeof o.mood === 'string' ? o.mood : undefined,
        use: typeof o.use === 'string' ? o.use : undefined,
        defaultDuration: typeof o.defaultDuration === 'number' ? o.defaultDuration : undefined,
        recommended: o.recommended === true,
        source,
      })
    },
    log,
  )

  // 9. Unregister an externally registered entry (built-in components / animations / sounds cannot be deleted)
  wrapApi(
    api,
    'classroom.unregister',
    async (args) => {
      const o = asRecord(args[0])
      const kind = typeof o.kind === 'string' ? o.kind : ''
      const id = asText(o.id || o.tag || o.verb || o.name).trim()
      if (!id) return { ok: false, message: '缺少 id（组件 tag / 动效 verb / 音效 name）' }
      if (kind === 'component') return unregisterClassroomComponent(id).then((ok) => ({ ok, message: ok ? '已注销组件' : '未找到外部组件或内置组件不可删' }))
      if (kind === 'animation') return unregisterClassroomAnimation(id).then((ok) => ({ ok, message: ok ? '已注销动效' : '未找到外部动效或内置动效不可删' }))
      if (kind === 'sound') return unregisterClassroomSound(id).then((ok) => ({ ok, message: ok ? '已注销音效' : '未找到外部音效' }))
      return { ok: false, message: 'kind 必须是 component / animation / sound' }
    },
    log,
  )

  // 8. course ⇄ XML: classroom files are saved under files/classrooms/*.lesson.xml; the Agent first
  //    gets the text with classroom.xml(course), then files.write; on reading, restore it with classroom.parse(xml).
  wrapApi(
    api,
    'classroom.xml',
    (args): Record<string, unknown> => {
      const o = asRecord(args[0])
      const course = (o.course ?? o) as LessonCourse
      if (!course || typeof course !== 'object' || !Array.isArray(course.scenes)) {
        return { ok: false, message: '要给完整 course（含 scenes 数组），先看 api.classroom.schema()' }
      }
      return { ok: true, xml: serializeLessonXml(course), ext: '.lesson.xml' }
    },
    log,
  )

  wrapApi(
    api,
    'classroom.parse',
    (args): Record<string, unknown> => {
      const o = asRecord(args[0])
      const xml = asText(o.xml ?? o.text)
      if (!xml.trim()) return { ok: false, message: '要给 XML 文本：{ xml }' }
      const parsed = parseLessonXml(xml)
      if (!parsed.ok) {
        return { ok: false, message: parsed.error, warnings: parsed.warnings }
      }
      return {
        ok: true,
        course: parsed.course,
        warnings: parsed.warnings,
        audit: auditCourse(parsed.course),
      }
    },
    log,
  )

  // 9. Static check (no frame rendered): verb whitelist / target pairing / subtitle discipline / data-hidden semantic / sfx validity
  wrapApi(
    api,
    'classroom.check',
    (args): Record<string, unknown> => {
      const o = asRecord(args[0])
      const xml = asText(o.xml ?? o.text)
      if (xml.trim()) {
        const parsed = parseLessonXml(xml)
        if (!parsed.ok) return { ok: false, errors: [parsed.error], warnings: parsed.warnings, summary: parsed.error }
        const audit = auditCourse(parsed.course)
        return {
          ok: true,
          target: 'xml',
          ...audit,
          summary: audit.errors.length
            ? audit.errors.length + ' 个错误，' + audit.warnings.length + ' 条提醒（改 XML 后重交）'
            : audit.warnings.length
              ? '结构通过，' + audit.warnings.length + ' 条提醒'
              : '体检通过',
        }
      }
      if (!opts.nodes) return { error: '这一轮没有节点能力（宿主未注入节点通道）' }
      const uuid = asText(o.target).trim()
      if (!uuid) return { error: 'classroom.check 要给 XML 文本 { xml }，或旧课堂节点 uuid：{ target }' }
      const node = opts.nodes.getNode(uuid)
      if (!node) return { error: '没有 uuid 为「' + uuid + '」的节点；先 api.node.list() 查清楚' }
      if (node.kind !== 'classroom') {
        return {
          error:
            node.kind === 'file'
              ? '课堂已经是 .lesson.xml 文件；用 files.read 读出 XML 后调 classroom.check({ xml })'
              : '「' + uuid + '」是 ' + node.kind + ' 节点，不是课堂节点',
        }
      }
      const content = node.data as { course?: LessonCourse }
      const audit = auditCourse(content?.course)
      const summary = audit.errors.length
        ? audit.errors.length + ' 个错误，' + audit.warnings.length + ' 条提醒（错误要修复：用 api.node.update 改好 course 后重交）'
        : audit.warnings.length
          ? '结构通过，' + audit.warnings.length + ' 条提醒'
          : '体检通过'
      return { ok: true, target: uuid, ...audit, summary }
    },
    log,
  )
}
