// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from 'vitest'

const memFiles = vi.hoisted(() => new Map<string, string>())
vi.mock('../src/lib/storage', () => ({
  userPath: (rel: string) => rel,
  userAbsPath: (rel: string) => `/mem/${rel}`,
  listUserDir: async (rel: string) =>
    rel === 'doc-design'
      ? [...memFiles.keys()]
          .filter((key) => key.startsWith('doc-design/'))
          .map((key) => ({ name: key.slice('doc-design/'.length), dir: false }))
      : [],
  readUserText: async (rel: string) => memFiles.get(rel) ?? null,
  writeUserText: async (rel: string, content: string) => {
    memFiles.set(rel, content)
    return true
  },
  removeUserPath: async (rel: string) => memFiles.delete(rel),
  mkdirUserPath: async () => true,
  onUserTextWritten: () => () => {},
}))

import {
  createClassroomAnimationFile,
  createClassroomComponentFile,
  createClassroomSoundFile,
  listClassroomComponents,
  listClassroomAnimations,
  registerClassroomComponent,
  registerClassroomAnimation,
  unregisterClassroomComponent,
  unregisterClassroomAnimation,
  getClassroomComponent,
  getClassroomAnimation,
} from '../src/learn/classroom/registry'
import { expandClassroomComponents } from '../src/learn/classroom/components'
import { buildApi } from '../src/agent/sandbox/api'
import { clearExternalModules } from '../src/lib/externalModules'

describe('Classroom Component & Animation Registry', () => {
  beforeEach(() => {
    localStorage.clear()
    memFiles.clear()
    clearExternalModules()
  })

  it('lists builtin components and animations', () => {
    const comps = listClassroomComponents()
    expect(comps.length).toBeGreaterThanOrEqual(12)
    expect(comps.some((c) => c.tag === 'ui-card')).toBe(true)
    expect(comps.some((c) => c.tag === 'ui-concept')).toBe(true)
    expect(comps.some((c) => c.tag === 'ui-compare')).toBe(true)

    const anims = listClassroomAnimations()
    expect(anims.length).toBeGreaterThanOrEqual(16)
    expect(anims.some((a) => a.verb === 'popIn')).toBe(true)
    expect(anims.some((a) => a.verb === 'bounce')).toBe(true)
    expect(anims.some((a) => a.verb === 'glow')).toBe(true)
    // The card library's display names match the runAnimeAnimation implementation names verbatim (slideInUp/Down were renamed to match the implementation)
    expect(anims.some((a) => a.verb === 'slideInTop')).toBe(true)
    expect(anims.some((a) => a.verb === 'slideInBottom')).toBe(true)
    expect(anims.some((a) => a.verb === 'slideInUp')).toBe(false)
    expect(anims.some((a) => a.verb === 'slideInDown')).toBe(false)
  })

  it('allows registering and unregistering external components', async () => {
    const source = `export default {
  kind: 'classroom-component',
  tag: 'ui-chem-reaction',
  name: '化学反应式',
  description: '展示化学方程式与反应条件',
  defaultProps: { equation: '2H2 + O2 -> 2H2O' },
  component: ({ content = '', props = {}, attrs = {} }) => {
    const merged = { ...props, ...attrs }
    return (
      <div className="chem-box">
        <h4>{merged.equation}</h4>
        <div className="chem-desc" dangerouslySetInnerHTML={{ __html: content }} />
      </div>
    )
  },
}`
    const regRes = await registerClassroomComponent({
      tag: 'ui-chem-reaction',
      name: '化学反应式',
      description: '展示化学方程式与反应条件',
      defaultProps: { equation: '2H2 + O2 -> 2H2O' },
      source,
    })
    expect(regRes.ok).toBe(true)
    expect(regRes.file).toContain('classroom-component--ui-chem-reaction.tsx')

    const comp = getClassroomComponent('ui-chem-reaction')
    expect(comp).toBeDefined()
    expect(comp?.source).toBe('external')
    expect(comp?.name).toBe('化学反应式')

    // Expand the custom component
    const inputHtml = '<ui-chem-reaction equation="N2 + 3H2 -> 2NH3">催化剂加热加压</ui-chem-reaction>'
    const expanded = expandClassroomComponents(inputHtml)
    expect(expanded).toContain('N2 + 3H2 -&gt; 2NH3')
    expect(expanded).toContain('催化剂加热加压')
    expect(expanded).toContain('chem-box')

    // Unregister
    const unreg = await unregisterClassroomComponent('ui-chem-reaction')
    expect(unreg).toBe(true)
    expect(getClassroomComponent('ui-chem-reaction')).toBeUndefined()
  })

  it('直接新建组件/动效/音效模板文件，不经过表单', async () => {
    const comp = await createClassroomComponentFile()
    expect(comp.ok).toBe(true)
    expect(comp.file).toMatch(/^doc-design\/classroom-component--ui-new-.+\.tsx$/)
    expect(memFiles.get(comp.file!)).toContain("kind: 'classroom-component'")
    expect(memFiles.get(comp.file!)).toContain('component:')

    const anim = await createClassroomAnimationFile()
    expect(anim.ok).toBe(true)
    expect(anim.file).toMatch(/^doc-design\/classroom-animation--new-.+\.tsx$/)
    expect(memFiles.get(anim.file!)).toContain("kind: 'classroom-animation'")

    const sound = await createClassroomSoundFile()
    expect(sound.ok).toBe(true)
    expect(sound.file).toMatch(/^doc-design\/classroom-sound--sound-.+\.tsx$/)
    expect(memFiles.get(sound.file!)).toContain('play(v, kit)')
  })

  it('allows registering and querying custom animations', async () => {
    const regRes = await registerClassroomAnimation({
      verb: 'quantumVibrate',
      name: '量子高频微颤',
      description: '极小幅度超高频微颤动',
      keyframes: { translateX: [-2, 2, -2], translateY: [1, -1, 1] },
      duration: 300,
    })
    expect(regRes.ok).toBe(true)

    const anim = getClassroomAnimation('quantumVibrate')
    expect(anim).toBeDefined()
    expect(anim?.source).toBe('external')
    expect(anim?.duration).toBe(300)

    const unreg = await unregisterClassroomAnimation('quantumVibrate')
    expect(unreg).toBe(true)
    expect(getClassroomAnimation('quantumVibrate')).toBeUndefined()
  })

  it('builtin 组件示例里的属性真的被展开器读（registry 示例 ↔ components.ts 对齐）', () => {
    // The old examples taught non-existent props (summary / note / ratio / variant) — a smoke pin against that regression
    expect(expandClassroomComponents('<ui-badge color="sky">重点</ui-badge>')).toContain('badge-sky')
    expect(expandClassroomComponents('<ui-concept term="极限" keypoint="要记">逼近</ui-concept>')).toContain('concept-keypoint')
    expect(expandClassroomComponents('<ui-quiz question="2+2?"><ui-option label="B">4</ui-option></ui-quiz>')).toContain('quiz-option')
    expect(expandClassroomComponents('<ui-steps><ui-step num="1" title="化简">先通分</ui-step></ui-steps>')).toContain('step-item')
    expect(expandClassroomComponents('<ui-formula latex="a^2+b^2=c^2" desc="勾股"></ui-formula>')).toContain('formula-box')
  })

  it('prohibits overwriting builtin components or invalid tags', async () => {
    const badTag = await registerClassroomComponent({
      tag: 'invalid_tag',
      name: '错格式',
      description: '...',
    })
    expect(badTag.ok).toBe(false)

    const overwriteBuiltin = await registerClassroomComponent({
      tag: 'ui-card',
      name: '覆盖卡片',
      description: '...',
    })
    expect(overwriteBuiltin.ok).toBe(false)
  })

  it('provides sandbox execute APIs under api.classroom.*', async () => {
    const { api } = buildApi({
      root: 'E:/test',
      activeUserId: 'u1',
    } as any)

    const classroomApi = (api as any).classroom
    expect(classroomApi).toBeDefined()
    expect(typeof classroomApi.components).toBe('function')
    expect(typeof classroomApi.animations).toBe('function')
    expect(typeof classroomApi.registerComponent).toBe('function')
    expect(typeof classroomApi.registerAnimation).toBe('function')
    expect(typeof classroomApi.schema).toBe('function')
    expect(typeof classroomApi.verbs).toBe('function')
    expect(typeof classroomApi.check).toBe('function')

    // Schema contract: shape plus a minimal complete example (the example itself must pass audit)
    const schemaRes = await classroomApi.schema()
    expect(schemaRes.ok).toBe(true)
    const example = schemaRes.schema.example.scenes[0]
    expect(Array.isArray(example.actions)).toBe(true)
    expect(example.actions[0].type).toBe('visual')

    // The verbs whitelist and the data-anim table are kept explicitly separate
    const verbsRes = await classroomApi.verbs()
    expect(verbsRes.ok).toBe(true)
    expect(verbsRes.state.some((v: { verb: string }) => v.verb === 'appear')).toBe(true)
    expect(verbsRes.anime.some((v: { verb: string }) => v.verb === 'slideInTop')).toBe(true)

    // check returns a "none" receipt when no node host is injected, instead of throwing
    const checkRes = await classroomApi.check({})
    expect(checkRes.error).toContain('node capability')

    // Agent queries components and animations
    const compsRes = await classroomApi.components()
    expect(compsRes.ok).toBe(true)
    expect(compsRes.components.length).toBeGreaterThanOrEqual(12)
    expect(compsRes.components[0].example).toBeUndefined()
    // The default list serves concurrent loading; the 31 examples must not blow the 32k receipt cap at once
    expect(JSON.stringify(compsRes).length).toBeLessThan(15000)
    const oneComp = await classroomApi.components({ tag: 'ui-formula' })
    expect(oneComp.components).toHaveLength(1)
    expect(oneComp.components[0].tag).toBe('ui-formula')
    expect(oneComp.components[0].example).toBeTruthy()

    // Newly created, unnamed component templates stay in the editor repo only and are excluded from the agent picker list
    const placeholder = await createClassroomComponentFile()
    expect(placeholder.ok).toBe(true)
    expect(listClassroomComponents().some((c) => c.name === 'Untitled classroom component')).toBe(true)
    const filteredRes = await classroomApi.components()
    expect(filteredRes.components.some((c: { name: string }) => c.name === 'Untitled classroom component')).toBe(false)

    const animsRes = await classroomApi.animations()
    expect(animsRes.ok).toBe(true)
    expect(animsRes.animations.length).toBeGreaterThanOrEqual(16)

    // Agent dynamically creates and registers a component
    const regRes = await classroomApi.registerComponent({
      tag: 'ui-algo-node',
      name: '算法拓扑节点',
      description: '表示图算法中的一个顶点',
      source: `export default {
  kind: 'classroom-component',
  tag: 'ui-algo-node',
  name: '算法拓扑节点',
  description: '表示图算法中的一个顶点',
  component: ({ props = {}, attrs = {} }) => <div className="algo-node">{props.title ?? attrs.title}</div>,
}`,
    })
    expect(regRes.ok).toBe(true)

    const checkComp = getClassroomComponent('ui-algo-node')
    expect(checkComp).toBeDefined()
    expect(checkComp?.name).toBe('算法拓扑节点')
  })
})

