/**
 * File-content generation spec library (the agent's knowledge base).
 *
 * File nodes on the canvas only reference real files; the 'generate content' button dispatches
 * the generic `file-content` workflow to the corresponding agent. Work first checks this
 * library for the target type's structure and conventions, then writes back to the **same file**.
 *
 * Only three kinds of **agent-generated files with a dedicated viewer** are registered:
 * superdoc (.sdoc.html), classroom (.lesson.xml), exam (.exam.xml). Plain Markdown / text /
 * TeX / Word / ordinary HTML are not registered — they are the user's raw materials or casual
 * files, with no 'generate from template' contract; the canvas shows no generate button for them
 * (see fileContentSpecIdOfNode).
 *
 * Layered basis:
 * - `listFileContentSpecs()` returns the summary only (id / name / extension / one-liner), readable at the role layer;
 * - `getFileContentSpec(id)` returns the full schema / guide / example, available only to the work layer.
 *
 * The content here is the 'format contract' the model writes from, not a runtime parser; after
 * writing, validation goes through `fileContent/validators.ts`'s `fileSpec.validate`, reusing the
 * lower-level `exam/xml.ts`, `classroom/xml.ts`, `superdocFile.ts` and existing viewer conventions.
 */

import type { FileData } from '../v4/model'
import type { NodeRecord } from '../v4/types'
import type { AgentProfileId } from '../../agent/agentProfile'
import { workflowSectionFor } from '../ai/workflowsGuide'

export type FileContentSpecId = 'superdoc' | 'classroom' | 'exam'

export interface FileContentSpecSummary {
  id: FileContentSpecId
  label: string
  extensions: string[]
  summary: string
  /** Suggested owning role; visible in the role-layer list too, to avoid dispatching to the wrong person in groups */
  agent?: AgentProfileId
}

export interface FileContentSpec extends FileContentSpecSummary {
  /** Structural skeleton of the file (tag and field conventions for HTML / XML) */
  schema: string
  /** This file type's own conventions and boundaries; the generic read-spec / write-back / self-check flow lives in the file-content workflow todoList and work execution base */
  guide: string
  /** A minimal sample that can be copied verbatim */
  example: string
  /** What fileSpec.validate checks after writing (API call conventions are given by the execution base) */
  validator: string
}

/** One-liner checklist for the content validator: describes check items only, to avoid repeating the whole flow on every get */
const VALIDATOR_HINTS: Record<FileContentSpecId, string> = {
  superdoc:
    'Extension .sdoc.html; complete html / head / body; unyra-viewer=superdoc marker; non-empty title; body visible chars > 0',
  classroom:
    'XML parseable; auditCourse has no errors; scene count > 0; unknown sounds / data-hidden deadlocks / deprecated checkpoint listed as warnings',
  exam: 'XML parseable; question count > 0; options / answers valid',
}

type SpecDraft = Omit<FileContentSpec, 'agent' | 'validator'>

const SPECS: Record<FileContentSpecId, SpecDraft> = {
  superdoc: {
    id: 'superdoc',
    label: 'Super document',
    extensions: ['.sdoc.html'],
    summary:
      'Super document (.sdoc.html): single-file interactive HTML whose script can call the agent execute API (high privilege); different from ordinary .html.',
    schema: `File name must be <name>.sdoc.html (ordinary web pages are .html; the two are not interchangeable).
Content must be a complete HTML document and declare in <head>:
<meta name="unyra-viewer" content="superdoc">

Otherwise the structure is free, but it must satisfy the super lab landing contract:
- <style> inline styles; html / body / main container backgrounds use host tokens var(--color-paper) / var(--color-sunken) / var(--color-card); every color — text, borders, fills, strokes, shadows, gradients, SVG/canvas — must derive from host theme variables (--color-paper / --color-card / --color-sunken / --color-ink / --color-line / --color-seal / --color-ok / --color-warn, etc.) via var() or color-mix(); never hard-code hex/rgb/rgba/hsl/named colors (including #fff / white / light gray)
- <script> inline script; do not depend on external CDNs, file:// or local absolute paths; must work offline
- Interactive elements use plain DOM + addEventListener; complex calculation functions: api.method.create first, then api.method.call
- Design visuals for 16:9 or adaptive containers; avoid fixed 1920px; Chinese body text
- Formulas use static HTML / pre-rendered text; do not depend on external KaTeX`,
    guide: [
      workflowSectionFor('superlab'),
      '- A super document is a single-file interactive experiment: styles, scripts, and data all inline; it must be playable when opened offline.',
      '- **Permission boundary**: super document scripts share the execute channel with the agent (api.node / api.files / api.process etc. all callable), so writing, modifying other nodes, and running processes are all possible. Therefore: implement only what the user explicitly asks for; never silently rewrite other nodes or files; for irreversible actions such as deletion, overwriting, or running external commands, first ask the user to confirm in the page.',
      '- Ordinary .html has no such channel and no unyra-viewer marker; if you need interactivity create a super document — do not stuff scripts into .html and pretend it is a super document.',
      '- Prefer static HTML / inline SVG for formulas and diagrams; do not depend on external CDNs.',
    ].join('\n\n'),
    example: `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="unyra-viewer" content="superdoc">
<title>极限实验</title>
<style>
  html,body{margin:0;background:var(--color-paper);color:var(--color-ink);font-family:var(--font-sans,system-ui)}
  main{min-height:100vh;display:grid;place-items:center;padding:24px}
  .stage{width:min(92vw,960px);aspect-ratio:16/9;border-radius:20px;border:1px solid var(--color-line);background:var(--color-card);padding:32px}
</style>
</head>
<body>
<main class="stage">
  <h1>拖一拖，看极限</h1>
  <input id="x" type="range" min="0.01" max="2" step="0.01" value="1">
  <output id="y"></output>
</main>
<script>
  const x=document.querySelector('#x'), y=document.querySelector('#y')
  const draw=()=>{ y.textContent = Math.sin(x.value)/x.value }
  x.addEventListener('input', draw); draw()
</script>
</body>
</html>
`,
  },

  classroom: {
    id: 'classroom',
    label: 'Classroom',
    extensions: ['.lesson.xml'],
    summary: 'Classroom courseware XML: lesson → scene → board + actions, played continuously on a timeline.',
    schema: `The file shape is .lesson.xml, but the full contract must be fetched live via api.classroom.schema():
<lesson version="1" id="course_xxx" title="Classroom title">
  <scene id="s1" title="Opening" sfx="whoosh">
    <board><![CDATA[<div id="stage">Stage HTML</div>]]></board>
    <actions>
      <visual verb="appear" target="stage"/>
      <wait duration="600"/>
      <speak>Narration line</speak>
    </actions>
  </scene>
</lesson>

Hard constraints (same standard as the classroom workflow):
- The action list tag is actions, not beats; actions may only be speak / visual / wait; old checkpoint is deprecated
- Draw before speaking: first use visual to reveal, expand, or highlight what this line explains, then use wait / blocking to let the visual settle, and only then schedule speak; never speak first and then pop up the content being explained
- visual verb must come from api.classroom.verbs(); every controlled element needs a unique id; initial hiding uses data-hidden and is revealed by a wake verb
- Stage is written inside board CDATA; HTML must not contain </board>
- 1920×1080 logical canvas, bottom 120px subtitle safe area (padding 56px 80px 120px), base font size 28px
- Every color must be derived dynamically from host theme tokens (--color-paper / --color-card / --color-sunken / --color-ink / --color-seal / --color-ok / --color-warn / --color-line, etc.) via var() or color-mix(); never hard-code hex/rgb/named colors or pure white / pure black text — both light paper and dark ink themes must stay readable
- Math formulas go only in ui-formula's latex attribute (no $ / $$ delimiters in the value); do not write bare formulas in other board text; narration reads formulas in the classroom language
- speak.text is the single source for subtitles and read-aloud; do not write a separate subtitle; each narration line is one natural sentence with no character-count limit (write naturally in the target language)`,
    guide: [
      workflowSectionFor('classroom'),
      '- A classroom is a reinterpretation: first read the source teaching document (`doc=` in the instruction, or the nearest doc found via parentId with non-empty data.teaching), and arrange scenes along its knowledge skeleton; if no body is found, ask for topic and scope — do not invent a separate course out of thin air.',
      '- The file name is determined by the XML course.title. When a classroom file node already exists, write to the node\'s current data.url, not a separate @files/classrooms/... path; only a new classroom uses the canonical path. After writing, the canvas may rename by course.title and sync node url/title — before delivery you must node.get read back and use the settled actual url and title.',
      '- The source document\'s must-memorize list / formula table / definition list must enter the classroom item by item, deleting none; if the layout is crowded, split scenes, use two columns, shrink font size, or reveal in stages — do not downgrade to narration or callout.',
      '- Zero data-anim is completely legal: a finished lesson can use only action.verb timeline actions; do not stuff data-anim names into action.verb just to "have animation".',
      '- Use api.classroom.xml(course) to serialize, then write back to the same .lesson.xml; do not hand-assemble unstable lowercase tags.',
      '- Draw before speaking; each narration line is one natural sentence with no character-count limit.',
    ].join('\n\n'),
    example: `<lesson version="1" id="course_demo" title="极限的定义">
  <scene id="s1" title="开场">
    <board><![CDATA[
      <div id="stage">
        <div id="cover" data-hidden>无限接近，是什么意思？</div>
      </div>
    ]]></board>
    <actions>
      <visual verb="appear" target="cover"/>
      <wait duration="600"/>
      <speak>先看一个反直觉的例子</speak>
    </actions>
  </scene>
  <scene id="s2" title="收束">
    <board><![CDATA[
      <div id="stage"><div id="end" data-hidden>极限描述的是趋势，不是终点</div></div>
    ]]></board>
    <actions>
      <visual verb="appear" target="end"/>
      <wait duration="500"/>
      <speak>本次课堂到这里，我们下次见</speak>
    </actions>
  </scene>
</lesson>
`,
  },

  exam: {
    id: 'exam',
    label: 'Exam paper',
    extensions: ['.exam.xml'],
    summary: 'Exam paper XML: exam → question → stem / option / answer / rubric.',
    schema: `<exam version="1" kind="test" level="medium" minutes="60" title="Paper title (optional, recommended)">
  <question id="q1" type="single" points="5">
    <stem><![CDATA[Question stem, may include $LaTeX$]]></stem>
    <option id="A"><![CDATA[Option A]]></option>
    <option id="B"><![CDATA[Option B]]></option>
    <answer>A</answer>
    <rubric><![CDATA[Scoring points / explanation]]></rubric>
  </question>
</exam>

Conventions:
- Root tag exam (also accepts unyra-exam / paper)
- Root attributes: kind = quiz|test|exam; level = easy|medium|hard|extreme; minutes is an integer;
  title is the paper title (optional; when present the canvas renames "Untitled paper" to it)
- Questions may sit directly under root or be wrapped in questions / sections / part; the parser strips wrappers
- question type accepts only single literals: single | multiple | truefalse | fill | short
  (Chinese aliases "单选 / 多选 / 判断 / 填空 / 简答" also parse; do not use values the parser does not recognize such as listening / reading / choice / 主观题).
  Defaults to single when omitted; points optional; stem goes in stem (aliases title/text)
- Options use option, directly under question or wrapped in options; missing ids are filled as A/B/C…
- Answers use one or more answer tags; true/false questions write true / false
- Explanations use rubric (aliases explanation / analysis)
- Images use <image><![CDATA[<svg …>…</svg>]]></image>
- Markdown, LaTeX, and SVG inside stems / options / explanations all go in CDATA to avoid escaping`,
    guide: [
      workflowSectionFor('exam'),
      '- Do not write attempt records into XML — attempt records are independent HTML nodes (.html) attached under the exam node.',
      '- Multiple-choice options need at least 2 items with unique ids; single-choice answer includes only one; give a rubric for every question.',
    ].join('\n\n'),
    example: `<exam version="1" kind="quiz" level="medium" minutes="10" title="重要极限小测">
  <question id="q1" type="single" points="1">
    <stem><![CDATA[$\\lim_{x\\to 0}\\frac{\\sin x}{x}$ 等于？]]></stem>
    <option id="A"><![CDATA[0]]></option>
    <option id="B"><![CDATA[1]]></option>
    <option id="C"><![CDATA[不存在]]></option>
    <answer>B</answer>
    <rubric><![CDATA[重要极限，直接代入得 1。]]></rubric>
  </question>
</exam>
`,
  },
}

export const FILE_CONTENT_SPEC_IDS = Object.keys(SPECS) as FileContentSpecId[]

/**
 * Which role owns content generation (which then dispatches work). Classroom / superdoc go to the
 * designer, exams to the examiner. The group channel names the receiver from this table instead of
 * guessing from the current tab.
 */
const SPEC_AGENT: Record<FileContentSpecId, AgentProfileId> = {
  superdoc: 'designer',
  classroom: 'designer',
  exam: 'examiner',
}

export function fileContentAgentOf(id: FileContentSpecId): AgentProfileId {
  return SPEC_AGENT[id]
}

export function listFileContentSpecs(): FileContentSpecSummary[] {
  return FILE_CONTENT_SPEC_IDS.map((id) => {
    const { schema: _schema, guide: _guide, example: _example, ...summary } = SPECS[id]
    return { ...summary, agent: SPEC_AGENT[id] }
  })
}

export function getFileContentSpec(id: string): FileContentSpec | null {
  const key = id.trim().toLowerCase() as FileContentSpecId
  const spec = SPECS[key]
  return spec ? { ...spec, agent: SPEC_AGENT[key], validator: VALIDATOR_HINTS[key] } : null
}

/**
 * Content generation command: a short command carrying locator params only.
 * The processing steps 'read spec → read source document → write back to the same file → call
 * validator → update summary / title → re-read node' live in the work execution base and are not
 * repeated per group message; type details are fetched live via api.fileSpec.get(spec).
 * `doc=` is the source teaching document (nearest real doc ancestor); classroom / superdoc create
 * from it rather than the work guessing.
 */
export function fileContentTaskText(
  specId: FileContentSpecId,
  nodeId: string,
  url: string,
  sourceDocId?: string,
): string {
  const doc = sourceDocId?.trim()
  return `[Content generation] spec=${specId} node=${nodeId} url=${url}${doc ? ` doc=${doc}` : ''}`
}

function normalizedExtOf(raw: string): string {
  const path = raw.split('?')[0].split('#')[0].replace(/\\/g, '/')
  const base = path.split('/').pop() ?? path
  const m = base.match(/(\.(?:lesson|exam)\.xml|\.sdoc\.html|\.[^.]+)$/i)
  return m ? m[1].toLowerCase() : ''
}

/**
 * File node → content generation spec id.
 *
 * Prefer viewer (the type the viewer itself recognizes is most reliable), then extension.
 * `.sdoc.html` and `.html` are different things: the former is a superdoc, the latter an ordinary
 * webpage — ordinary webpages are not in the registry, so a plain .html gets no spec and the
 * canvas shows no generate button for it.
 */
export function fileContentSpecIdOfNode(node: NodeRecord<'file'>): FileContentSpecId | null {
  return fileContentSpecIdOfData(node.data, node.title)
}

export function fileContentSpecIdOfData(data: FileData, title = ''): FileContentSpecId | null {
  if (data.fileKind === 'web' || /^https?:/i.test(data.url ?? '')) return null
  if (data.viewer === 'exam') return 'exam'
  if (data.viewer === 'superdoc') return 'superdoc'
  if (data.viewer === 'classroom') return 'classroom'
  const ext = normalizedExtOf(data.url || title)
  if (ext === '.exam.xml') return 'exam'
  if (ext === '.lesson.xml') return 'classroom'
  if (ext === '.sdoc.html') return 'superdoc'
  return null
}

/**
 * 'Skeleton only, no content' check. Files that cannot be determined are treated as non-empty, to
 * avoid attaching a generate button that would overwrite an already-contentful file.
 */
export function isFileContentEmpty(node: NodeRecord<'file'>): boolean {
  const data = node.data
  const kind = fileContentSpecIdOfNode(node)
  if (kind === 'exam') {
    return (data.exam?.questions.length ?? data.viewerMeta?.questions ?? 0) === 0
  }
  if (kind === 'superdoc') return data.viewerMeta?.chars === 0
  if (kind === 'classroom') return data.viewerMeta?.scenes === 0
  return data.contentEmpty === true
}