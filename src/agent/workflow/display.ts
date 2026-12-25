/**
 * Display-only localization for built-in workflows.
 *
 * Built-in definitions in the registry are the single source of truth handed to agents
 * (English names/descriptions/params/todoList). The settings UI uses this layer to show
 * localized names, descriptions, and parameter descriptions without changing what the
 * role or work agents receive.
 */
import { t } from '../../i18n'
import type { WorkflowDefinition } from './types'

interface BuiltinWorkflowCopy {
  name: string
  description: string
  params?: Record<string, string>
}

const ZH_COPY: Record<string, BuiltinWorkflowCopy> = {
  'learning-path': {
    name: 'Learning path planning',
    description:
      'Use only when the user names a concrete knowledge point/topic with long-term intent (\'want to study systematically, plan a learning path\'); not for chitchat or single-question Q&A. Produce one learning-path doc with unyra:learn links; never pre-create chapter subdocs.',
    params: {
      topic: 'concrete knowledge point or topic raised by the user',
      language: 'Explanation language; defaults to profile language',
      goal: 'Learning goal / purpose (e.g. exams, work, hobby); optional',
      dailyMinutes: 'Minutes available per day; optional',
    },
  },
  'teach-doc': {
    name: 'Generate teaching document',
    description:
      'Write or rewrite one teaching handout for a concrete knowledge point; never build a learning path or chapter tree.',
    params: {
      topic: 'Concrete knowledge point or chapter name',
      docId: 'Target doc id; omitted = reuse same-named handout or create',
      parentId: 'Parent id when creating; omitted = top-level',
      title: 'Title for creating or duplicate check; omitted = topic',
      language: 'Explanation language',
      goal: 'Outcome after finishing',
      depth: 'Explanation depth',
    },
  },
  'import-materials': {
    name: 'Import study materials',
    description:
      'Use only when the user explicitly provides a material source (local folder path, file path, or multi-line file list) and asks to "import materials / build a library / put materials into the topology"; do not trigger for ordinary reading, summarizing, Q&A, or just opening one file. Approach: copy sources verbatim into the current goal\'s files area (`@files/imports/...`), then build a "library" root doc + directory subdocs + one reference node per file according to the directory structure.',
    params: {
      source: 'Material source: absolute path of a local folder, or absolute path(s) of one/multiple files (separate multiple with newlines)',
      title: 'Library name; optional',
      language: 'Language for document and node titles; optional',
      keepStructure: 'Whether to keep source directory hierarchy: yes groups by directory; no flattens everything under one library document; optional',
    },
  },
  'images-to-pdf': {
    name: 'Images to PDF',
    description:
      'Use only when the study material provided by the user consists of scattered page images / scans / screenshots of the same article, or the user explicitly asks to organize loose images into one readable document. Approach: combine images in reading order into one article-level PDF, then create only one PDF file node — never one node per image. Do not trigger for a single image, an unrelated image collection, or when the user just wants to view one image.',
    params: {
      images: 'List of image paths for the same article: absolute paths or @files paths, separate multiple with newlines; array order is PDF page order',
      title: 'Article title, used as PDF title and file node title; optional',
      parentId: 'Parent node uuid for the PDF file node; optional — omit to create a standalone file node',
      language: 'Language for file node title and delivery notes; optional',
    },
  },
  research: {
    name: 'Web research',
    description: 'Investigate sources around a topic and produce citable conclusions.',
    params: { topic: 'Research topic' },
  },
  'fix-render': {
    name: 'Fix content rendering',
    description: 'Locate parse / render failures in the specified document and fix them until it displays normally.',
    params: { docId: 'Document node id to fix' },
  },
  dispatch: {
    name: 'Task dispatch',
    description: 'Break a goal into executable steps and assign them to suitable roles / works.',
    params: { goal: 'Description of the goal to accomplish' },
  },
  'exam-paper': {
    name: 'Generate exam paper',
    description:
      'Create an exam from a teaching document: read the document and question contract, verify authoritative question types, write the whole paper in one pass and self-check. Prefer a diagnostic paper when the document is empty.',
    params: {
      docId: 'Document node id serving as the exam basis',
      count: 'Total question count when objectiveCount/subjectiveCount are absent',
      objectiveCount: 'Objective question count (single/multiple/truefalse); optional',
      subjectiveCount: 'Subjective question count (fill/short); optional',
      examKind: 'Exam type: quiz / test / exam / openbook; optional',
      level: 'Difficulty: easy / medium / hard / extreme; optional',
      focus: 'Knowledge points or chapters to focus on; optional',
      language: 'Question language; optional',
      minutes: 'Time limit; optional; auto estimates from question count and difficulty (quiz / openbook default 0)',
      examId: 'Existing blank exam node id; omit when none exists',
    },
  },
  'exam-grade': {
    name: 'Grade exam',
    description:
      'Grade one submitted attempt and write explanations for wrong answers; always use the given attemptId and never drifts to the latest attempt; modify only the evaluation layer, never user answer facts.',
    params: {
      attemptId: 'Attempt record id to grade; must be passed exactly',
      standard: 'Grading standard; optional',
      language: 'Language for comments and explanations; optional',
    },
  },
  classroom: {
    name: 'Generate classroom',
    description:
      'Turn a teaching doc into a 16:9 video-style classroom: read doc and contract, write a director script with one focus per scene, close with classroom.check. No checkpoints or click-to-continue.',
    params: {
      docId: 'Source teaching doc id (walk parentId upward if given the shell)',
      classroomId: 'Existing classroom file node id; omit when none',
      goal: 'Learning difficulty to solve; optional',
      sceneCount: 'Scene count; optional',
      language: 'Subtitle/narration language; optional',
    },
  },
  superdoc: {
    name: 'Generate super document',
    description:
      'Turn a knowledge point, experiment, or visualization idea into a self-contained interactive HTML super document; use when the user asks for "a super lab / operable demo / interactive simulation / generate a super document". Not an ordinary handout — the artifact must be clickable, editable, and show feedback.',
    params: {
      topic: 'Topic the super document should demonstrate / verify',
      docId: 'Host target node id; omit when there is no host target',
      superdocId: 'Existing super document file node id; omit when no shell exists',
      goal: 'What the user should observe / learn after playing; optional',
      language: 'UI copy language; optional',
    },
  },
  'file-content': {
    name: 'Generate file content',
    description:
      'Generate content for an empty file node from its registered content-generation spec: follow the content-generation skill, generate and write back to the same file, validate, then deliver. Use when a file node content-generation action is dispatched.',
    params: {
      spec: 'Content-generation spec id (superdoc, classroom, exam, openbook)',
      node: 'Target file node id; generated content is written back to the same file this node points to',
      url: 'Current file url of the node; always read node.get first for the live url in case the title renamed it',
      doc: 'Nearest upstream teaching document node id for source context; "none" when there is no source document',
    },
  },
}

/** Return a copy safe to render in the UI; unknown/custom workflows pass through untouched. */
export function localizeWorkflowForDisplay(wf: WorkflowDefinition): WorkflowDefinition {
  const copy = ZH_COPY[wf.id]
  if (!copy) return wf
  return {
    ...wf,
    name: t(copy.name),
    description: t(copy.description),
    params: wf.params.map((param) => {
      const description = copy.params?.[param.name]
      return description ? { ...param, description: t(description) } : param
    }),
  }
}