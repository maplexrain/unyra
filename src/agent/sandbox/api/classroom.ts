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
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions } from '../types'

const VALID_SFX_CATEGORIES = new Set<SfxCategory>(['transition', 'accent', 'rhythm', 'feedback'])

/**
 * Placeholder left by the new-component template: unnamed, description still template wording; it
 * should not enter the agent's selection list. The `ui-new-` tag prefix is the stable signal;
 * the English placeholder name is matched as a fallback.
 */
const PLACEHOLDER_NAMES = ['Untitled classroom component']

function isPlaceholderComponent(component: ClassroomComponentDef): boolean {
  return PLACEHOLDER_NAMES.includes(component.name.trim()) || component.tag.startsWith('ui-new-')
}

export function installClassroomModule(ctx: ApiModuleContext): void {
  const nodes = ctx.service<NonNullable<SandboxOptions['nodes']>>('nodes')
  const { api, log } = ctx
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
      note: 'state = timeline state verbs (reversible, seek-reproducible); anime = animation verbs through the anime.js channel. data-anim is a separate scene-mount entrance table: api.classroom.animations()',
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
          : { note: 'By default returns only tag / name / description / category; after picking one pass { tag } for its full example and defaultProps.' }),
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
        tip: 'Sound effects are punctuation, not wallpaper: give 1–3 dramatic beats per scene params.sfx (or scene.sfx); countUp/typewriter/stamp/tada already carry sound (pass none to mute). Classrooms play continuously with no checkpoints',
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
        return { ok: false, message: 'Must specify component tag, e.g. ui-experiment' }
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
        return { ok: false, message: 'Must specify animation verb, e.g. spiralZoom' }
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
      if (!name) return { ok: false, message: 'Must specify sound name, e.g. wood-chime' }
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
      if (!id) return { ok: false, message: 'Missing id (component tag / animation verb / sound name)' }
      if (kind === 'component') return unregisterClassroomComponent(id).then((ok) => ({ ok, message: ok ? 'Component unregistered' : 'External component not found, or built-in components cannot be deleted' }))
      if (kind === 'animation') return unregisterClassroomAnimation(id).then((ok) => ({ ok, message: ok ? 'Animation unregistered' : 'External animation not found, or built-in animations cannot be deleted' }))
      if (kind === 'sound') return unregisterClassroomSound(id).then((ok) => ({ ok, message: ok ? 'Sound unregistered' : 'External sound not found' }))
      return { ok: false, message: 'kind must be component / animation / sound' }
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
        return { ok: false, message: 'Provide a full course (with scenes array); check api.classroom.schema() first' }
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
      if (!xml.trim()) return { ok: false, message: 'Provide XML text: { xml }' }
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
            ? audit.errors.length + ' error(s), ' + audit.warnings.length + ' warning(s) (fix XML and resubmit)'
            : audit.warnings.length
              ? 'Structure passed, ' + audit.warnings.length + ' warning(s)'
              : 'Audit passed',
        }
      }
      if (!nodes) return { error: 'No node capability in this round (host did not inject the node channel)' }
      const uuid = asText(o.target).trim()
      if (!uuid) return { error: 'classroom.check takes XML text { xml }, or a legacy classroom node uuid: { target }' }
      const node = nodes.getNode(uuid)
      if (!node) return { error: 'No node with uuid "' + uuid + '"; check with api.node.list() first' }
      if (node.kind !== 'classroom') {
        return {
          error:
            node.kind === 'file'
              ? 'Classroom is already a .lesson.xml file; read the XML with files.read then call classroom.check({ xml })'
              : '"' + uuid + '" is a ' + node.kind + ' node, not a classroom node',
        }
      }
      const content = node.data as { course?: LessonCourse }
      const audit = auditCourse(content?.course)
      const summary = audit.errors.length
        ? audit.errors.length + ' error(s), ' + audit.warnings.length + ' warning(s) (fix errors: update course with api.node.update and resubmit)'
        : audit.warnings.length
          ? 'Structure passed, ' + audit.warnings.length + ' warning(s)'
          : 'Audit passed'
      return { ok: true, target: uuid, ...audit, summary }
    },
    log,
  )
}

/** Compatibility wrapper for existing callers/tests. */
export function installClassroom(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  installClassroomModule(legacyApiModuleContext(api, opts, log))
}
