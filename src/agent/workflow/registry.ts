/**
 * Workflow registry: **owned by the Agent entity, registered into the content dispatcher
 * after load**.
 *
 * - Built-in workflows are determined by the base role and are read-only;
 * - User-added / modified workflows land directly in `AgentProfile.workflowDefs`, following
 *   the entity;
 * - There is no global definition table and no `workflowRefs` claim relationship;
 *   `workflowDispatcherIndex` registers each entity's held definitions into a "workflow id →
 *   owning Agent" lookup table.
 *
 * `BUILTIN_WORKFLOWS` is only each built-in role's default procedure plane, not a global
 * registry.
 */
import { AGENT_ROLE_IDS, baseVoiceOfAgent, isBuiltinAgentId, type AgentProfile, type AgentProfileId } from '../agentProfile'
import {
  normalizeWorkflowDefinition,
  normalizeWorkflowDefinitions,
  type WorkflowDefinition,
} from './types'

const TUTOR_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'learning-path',
    name: 'Learning path planning',
    description:
      'Use only when the user names a concrete knowledge point / topic and expresses a long-term learning intent such as "want to study systematically, plan a learning path, learn from scratch, guide me in"; do not trigger for chitchat, single-question Q&A, temporary explanations, or just wanting a piece of material. Produce only one learning-path teaching document: chapters are declared with `unyra:learn` links; do not pre-create chapter subdocuments — when the learner clicks a link, jump to an existing same-named node, or create and generate it only if none exists.',
    params: [
      {
        name: 'topic',
        description: 'Learning target: the concrete knowledge point or topic raised by the user (not a vague "study")',
      },
      {
        name: 'language',
        description: 'Explanation language; defaults to the language in the user profile',
        defaultFrom: 'profile.language',
      },
      {
        name: 'goal',
        description: 'Learning goal / purpose (e.g. exams, work, hobby); optional',
        default: 'Build an actionable learning path',
      },
      {
        name: 'dailyMinutes',
        description: 'Minutes available per day; optional',
        default: 30,
      },
    ],
    todoList: [
      'Single load: concurrently call task.list / node.list / node.help("doc") / userInfo.get in the same turn; component signature queries (design.component.list) belong to the next step: await them separately right after this batch; await all, read back doc createFields/updateFields, write topology and field specs into api.tmp, only read tmp afterward, no repeated loading',
      'Optional component load + assessment and research: first check whether api.design exists: if so, separately await design.component.list() for the component signatures needed this time (do not fetch all), otherwise skip without retry; then verify against the profile using {{language}}, goal "{{goal}}", and {{dailyMinutes}} minutes/day; use web.search({ query, count: 5 }) for snippets only (default contentMode:"snippet"), pick 1–3 and use fetch to read content, record each actually cited source (title, url, whether downloadable, local target) in api.tmp; before searching, browse existing file/source nodes under the target document (or current goal) and reuse them; store research summary in api.tmp; finally ask only if a genuinely missing answer changes the artifact (direction/scope/difficulty); for non-blocking profile gaps (major/background/habits) send NO api.ask — state the assumption in the doc and rely on the Quiz starting-point self-check; never ask for existing defaults',
      'Write the path in one pass: first node.list to find a doc already carrying a path for this goal (root node or topic-named doc): if found, node.update the same one; otherwise node.create one doc (title, 1–3 tags, data.description, data.teaching); write 3–8 chapter entries in learning order in the body [chapter name](unyra:learn "why it is ordered here"); build only this one doc — no node.create for chapters, no empty placeholders; the id/kind returned by create is the assertion basis',
      'Attach cited source nodes under the path document: use the path document id from the write step as parentId; check file nodes across the whole goal first and reuse/update same-url ones — same-URL web sources are unique per goal, and node.create({ kind:"file", data:{ fileKind:"web", url } }) returns the existing node with reused:true instead of duplicating it under another document (reuse = reference the existing node id, not create a second node); only create when no same-URL node exists in the goal: web page → node.create({ kind: "file", title, parentId, tags, data: { fileKind: "web", url } }); downloadable resource (PDF/document/slides/dataset/image/archive) → api.files.download(url, "@files/sources/<safe filename>") first, then node.create({ kind: "file", title, parentId, tags, data: { fileKind: "local", url: "<actual returned path>" } }); only cited sources, never text-only citations or filler nodes',
      'Lightweight verification and fixes: node.list once for same-name conflicts, and use hasTeaching / teachingLength to confirm the path body is non-empty; read the body once more with node.get only if needed (2 reads total). Verify every chapter is a unyra:learn entry, no pre-created chapter subdocuments or empty placeholders, no duplicate names, every cited source has a child file node under the path document and local source files exist; fix only necessary fields, do not re-read the same node',
      'Close and deliver: deliver "learning-path teaching document ×1"; confirm all todos are flagged via task.list then task.submit, then call host.send with text naming the path doc id, attached source node ids, and reference sources, PLUS delivery: { files: [{ path: "@docs/<path doc uuid>", action: "created" (use "updated" if an existing doc was updated) }, ...source file nodes using their actual read-back file path], sources: [{ title, url }] } (include every cited source URL; sources: [] when none — a doc node is a file artifact, so delivery MUST NOT be omitted); check the receipt deliveryAccepted.attached is true, then clearly tell the role that chapters are generated only after the learner clicks a learn entry — do not pre-create or batch-write chapter bodies in this round',
    ],
  },
  {
    id: 'teach-doc',
    name: 'Generate teaching document',
    description:
      'Write or rewrite one teaching document (handout) for a concrete knowledge point; do not generate a learning path or build a chapter tree; use when the user says "teach it, write a handout, generate a teaching document, explain this knowledge point systematically". If the user wants a long-term learning path, use learning-path instead.',
    params: [
      {
        name: 'topic',
        description: 'Teaching topic: a concrete knowledge point or chapter name (not a vague "study")',
      },
      {
        name: 'docId',
        description:
          'Target document node id; null / omitted = no existing node, so the work first checks by title/current goal for duplicates, reusing a same-named handout if present, otherwise creates a new one. Do not treat "null" as a document id.',
        optional: true,
      },
      {
        name: 'parentId',
        description:
          'Parent node id to attach to when creating; null / omitted = no parent specified, create as a top-level node of the goal. A new goal has no automatic root — do not assume "attach to root".',
        optional: true,
      },
      {
        name: 'title',
        description: 'Title used when creating or checking duplicates; null / omitted = use topic. To write into a specific chapter, pass parentId + title together.',
        optional: true,
      },
      {
        name: 'language',
        description: 'Explanation language; optional',
        default: 'Chinese (zh-CN)',
      },
      {
        name: 'goal',
        description: 'Outcome after finishing; optional',
        default: 'Be able to independently understand and apply this knowledge point',
      },
      {
        name: 'depth',
        description: 'Explanation depth; optional',
        default: 'From beginner-friendly to practical (intuition and examples first, then definitions and derivations)',
      },
    ],
    todoList: [
      'Single load: concurrently call task.list / node.list / node.help("doc") / userInfo.get; component signature queries (design.component.list) belong to the next step: await them separately right after this batch; await all, read back doc createFields/updateFields, write conclusions into api.tmp, no repeated loading',
      'Optional component load + locate and research: first check whether api.design exists: if so, separately await design.component.list() for components needed this time, otherwise skip without retry; then locate using docId={{docId}} (null=unspecified, check duplicates first), parentId={{parentId}} (null=no parent, goal has no automatic root), title={{title}} (null=use {{topic}}): when docId is null / empty / new, do not create directly — check duplicates first by node.list for a teaching doc under the current goal titled "{{title}} (or {{topic}} when unspecified)"; if found, node.get once to reuse and update; otherwise prepare to create; if parentId is given, verify the parent exists and is not another goal; before web search, browse existing file/source nodes under the target document (when docId exists) and current goal and reuse their content; use web.search({ query, count: 5 }) for snippets only, pick 1–3 and use fetch to read content, record each actually cited source (title, url, whether downloadable, local target) in api.tmp; decide detail level by {{language}}, goal "{{goal}}", depth "{{depth}}"',
      'Write thoroughly in one pass: for creation use node.create doc (title prefers {{title}}, else {{topic}}; include parentId={{parentId}} only if not null; if null omit parentId and create as a top-level node of the goal — do not create a separate root document just to "attach to root"; data.description 150–300 chars, data.teaching body), for an existing node directly node.update the same one; structure the body as "intuition/examples → definitions and derivation → worked examples → common pitfalls → summary", no chapter nodes; avoid spaces and special characters in the title; the returned id/kind is the assertion; keep the resulting teaching document id for source attachment',
      'Attach cited source nodes under this teaching document: use this document id as parentId; check file nodes across the whole goal first and reuse/update same-url ones — same-URL web sources are unique per goal, and node.create({ kind:"file", data:{ fileKind:"web", url } }) returns the existing node with reused:true instead of duplicating it under another document (reuse = reference the existing node id, not create a second node); only create when no same-URL node exists in the goal: web page → node.create({ kind: "file", title, parentId, tags, data: { fileKind: "web", url } }); downloadable resource (PDF/document/slides/dataset/image/archive) → api.files.download(url, "@files/sources/<safe filename>") first, then node.create({ kind: "file", title, parentId, tags, data: { fileKind: "local", url: "<actual returned path>" } }); never leave citations as plain text only, and never attach a source to the wrong document',
      'Lightweight verification: read the finished doc once; doc body is in data.teaching; verify it covers the topic, has examples and sources, no empty sections or placeholders, every cited source has a child file node under this document and downloaded files exist; fill only necessary gaps, do not re-read the same node',
      'Close and deliver: confirm all todos are flagged via task.list then task.submit, then call host.send with text naming the doc id, title, attached source node ids, and reference sources, PLUS delivery: { files: [{ path: "@docs/<doc uuid>", action: "created" (use "updated" if reused) }, ...source file nodes using their actual read-back file path], sources: [{ title, url }] } (sources: [] when none — never omit delivery for a doc artifact; check receipt deliveryAccepted.attached); clearly state this is a single teaching document with no expanded chapter structure — plan a path separately if needed',
    ],
  },
  {
    id: 'import-materials',
    name: 'Import study materials',
    description:
      'Use only when the user explicitly provides a material source (local folder path, file path, or multi-line file list) and asks to "import materials / build a library / put materials into the topology"; do not trigger for ordinary reading, summarizing, Q&A, or just opening one file. Approach: copy sources verbatim into the current goal\'s files area (`@files/imports/...`), then build a "library" root doc + directory subdocs + one reference node per file according to the directory structure.',
    params: [
      {
        name: 'source',
        description: 'Material source: absolute path of a local folder, or absolute path(s) of one/multiple files (separate multiple with newlines)',
      },
      {
        name: 'title',
        description: 'Library name; optional',
        default: 'Study library',
      },
      {
        name: 'language',
        description: 'Language for document and node titles; optional',
        default: 'Chinese (zh-CN)',
      },
      {
        name: 'keepStructure',
        description: 'Whether to keep source directory hierarchy: yes groups by directory; no flattens everything under one library document; optional',
        default: 'yes',
      },
    ],
    todoList: [
      'Single load and source check: concurrently call task.list / node.list / node.help("doc") / node.help("file") / userInfo.get, await all. Split {{source}} by newline into a path list (semicolon also accepted), files.stat each to determine file or directory; allow only "one directory" or "one/multiple files", not a mixed list. For a directory, recurse the whole tree with files.list + files.stat and record relative paths, is-directory, byte sizes, top-level groups, and total file count into api.tmp; for a file list record each file\'s absolute path, file name, and byte size. Record directory structure only; do not read file contents or stuff them into context. If the source is unreadable, send ask once for the correct path — do not guess.',
      'Copy verbatim into the goal files area: use `@files/imports/<safe-short-name>-<8-random-chars>` as the target root (strip spaces and illegal chars from title, ensure the directory does not exist; change suffix if it does). For a directory source use one files.copy(source, targetRoot, { overwrite: false }) recursive copy (do not pre-create target root, to avoid an extra nested directory); for file sources first files.mkdir targetRoot, then copy each file to `targetRoot/<original file name>`, using `targetRoot/<index>-<original file name>` on name conflicts. After copying, files.stat each to confirm top-level existence, and write the mapping "source relative path → @files/imports/... reference" into api.tmp. Binary files, PDFs, and images also use files.copy — never read text one by one and write back.',
      'Build root document and directory subdocuments: node.create doc for the "{{title}}" root document (data.description 150–300 chars describing source, directory count, file count, and usage; data.teaching writes a one-page library overview including directory tree and "which file to start with" advice); then create one doc subdocument per top-level directory (parentId=root doc id, title=directory name, data.description describes the directory, data.teaching lists its files and reading order); if the root directory directly contains files or the source is a multi-file list, add a "Root files" subdocument; when keepStructure=no create only one "Library files" subdocument. Every chapter is a doc subdocument attached directly to the root document or parent directory; the id/kind in the create receipt is the assertion — do not re-read after creating.',
      'Build directory documents and file reference nodes: follow the directory structure in api.tmp, reusing already-created top-level directory subdocs directly; for nested subdirectories create doc again (title=directory name, parentId=nearest parent directory doc id, data.description describes the directory, data.teaching lists its files and reading order). Merge images before creating nodes: for consecutive images / scanned pages of the same article (e.g. page-01, page-02 with the same prefix, or scattered images of the same handout in one directory), first use `api.files.imagesToPdf({ images: ordered path array, output: "@files/imports/.../<article name>.pdf", title })` to make one article-level PDF, then create one file node only for that PDF; even a single standalone image is merged into a single-page PDF, no pure image nodes; keep original images in the copied files directory, never create one file node per image; if a directory contains multiple articles, make one PDF per article. Then create file nodes for non-image files one by one (title=file name, parentId=owning directory doc id, data.fileKind="local", data.url=`@files/imports/.../<relative path>`). keepStructure={{keepStructure}}; if no, attach all file nodes directly under the "Library files" subdocument. File nodes reference only the copied path, never the original source path.',
      'Reconcile and close: read all nodes with one node.list, count directory subdocuments under the root (including nested) and file nodes; total file nodes must equal the "logical material count" in api.tmp (image groups count as one PDF, not per original image); then spot-check 3–5 file nodes\' data.url with files.stat to confirm readability. For missing files create only the missing ones, do not rebuild the whole tree; do not hand-write canvas coordinates, the topology lays out automatically. Confirm all todos are flagged via task.list then task.submit, then use host.send to deliver root doc id, directory subdoc ids, copied files location, directory count, logical material count, and source path; include delivery: { files: [{ path: "@docs/<root doc uuid>", action: "created" }, ...directory subdocs as @docs/<uuid>, ...file nodes as their actual @files/... paths], sources: [] } and check receipt deliveryAccepted.attached; clearly state materials were "copied" not moved, and the original directory is unchanged.',
    ],
  },
  {
    id: 'images-to-pdf',
    name: 'Images to PDF',
    description:
      'Use only when the study material provided by the user consists of scattered page images / scans / screenshots of the same article, or the user explicitly asks to organize loose images into one readable document. Approach: combine images in reading order into one article-level PDF, then create only one PDF file node — never one node per image. Do not trigger for a single image, an unrelated image collection, or when the user just wants to view one image.',
    params: [
      {
        name: 'images',
        description: 'List of image paths for the same article: absolute paths or @files paths, separate multiple with newlines; array order is PDF page order',
      },
      {
        name: 'title',
        description: 'Article title, used as PDF title and file node title; optional',
        default: 'Image material',
      },
      {
        name: 'parentId',
        description: 'Parent node uuid for the PDF file node; optional — omit to create a standalone file node',
        default: '(standalone file node)',
      },
      {
        name: 'language',
        description: 'Language for file node title and delivery notes; optional',
        default: 'Chinese (zh-CN)',
      },
    ],
    todoList: [
      'Load and group: first task.list / node.help("file") / userInfo.get; split {{images}} by newline, files.stat each to confirm it is an image file, files.list directories first. Group by article: consecutive pages with the same prefix, or the same handout in one directory, form one group; one PDF per group. If the user\'s images clearly belong to multiple articles, split into multiple PDFs; if unclear, send ask once — do not force them together. Write the ordered image list and output path into api.tmp.',
      'Combine into PDF: use `api.files.imagesToPdf({ images: ordered path array, output: "@files/<safe title>.pdf", title: "{{title}}" })`; page order strictly follows api.tmp, do not reorder by directory traversal. Only PNG/JPEG supported; convert WebP/GIF formats first. After combining, files.stat to confirm PDF size > 0 and pageCount equals image count; do not stuff each image\'s base64 or body into context.',
      'Create only one file node: `api.node.create({ kind: "file", title: "{{title}}.pdf", tags: ["material","PDF"], data: { fileKind: "local", url: "@files/<safe title>.pdf" } })`, include parentId only when a real parent node uuid is available. Never create one file node per original image; let the PDF file node stand alone if no suitable parent. If a same-named node exists, use node.search to reuse/update — do not create duplicates.',
      'Close and deliver: node.list spot-check that only a PDF file node was added this round, no image nodes; confirm all todos are flagged via task.list then task.submit, then use host.send to deliver PDF path, page count, file node id, and a note that "original images are source files only and not in the topology"; include delivery: { files: [{ path: <actual PDF file path>, action: "created" }], sources: [] } and check receipt deliveryAccepted.attached. If the user previously created image nodes, only mention they can be cleaned up — do not delete on your own.',
    ],
  },
  {
    id: 'research',
    name: 'Web research',
    description: 'Investigate sources around a topic and produce citable conclusions.',
    params: [{ name: 'topic', description: 'Research topic' }],
    todoList: [
      'Break down the research topic: {{topic}}',
      'Search and select authoritative sources',
      'Read each original source and verify key facts',
      'Summarize conclusions, disagreements, and citable sources',
    ],
  },
  {
    id: 'fix-render',
    name: 'Fix content rendering',
    description: 'Locate parse / render failures in the specified document and fix them until it displays normally.',
    params: [{ name: 'docId', description: 'Document node id to fix' }],
    todoList: [
      'Read document {{docId}} and reproduce the render failure',
      'Locate the minimal failing snippet and the syntax cause',
      'Fix the body of {{docId}} and re-render',
      'Regression-check that other diagrams and formulas were not broken',
    ],
  },
]

const DISPATCHER_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'dispatch',
    name: 'Task dispatch',
    description: 'Break a goal into executable steps and assign them to suitable roles / works.',
    params: [{ name: 'goal', description: 'Description of the goal to accomplish' }],
    todoList: [
      'Break down the goal: {{goal}}',
      'Determine which roles / works need to take part',
      'Assign each item and record the owner',
      'Collect returns from each owner and verify delivery',
    ],
  },
]

/**
 * Generic file-content generation workflow shared by the content-writing roles (designer /
 * examiner). The canvas file-node "generate content" action dispatches this workflow to the
 * spec's owning role; the role forwards it to work, and work follows the todoList: read the
 * fileSpec guide, generate and write back the same file, validate, then deliver.
 */
const FILE_CONTENT_WORKFLOW: WorkflowDefinition = {
  id: 'file-content',
  name: 'Generate file content',
  description:
    'Generate content for an empty file node from its registered content-generation spec: read the spec guide, generate and write back to the same file, validate, then deliver. Use when a file node content-generation action is dispatched.',
  params: [
    {
      name: 'spec',
      description: 'Content-generation spec id from api.fileSpec.list() (e.g. superdoc, classroom, exam)',
    },
    {
      name: 'node',
      description: 'Target file node id; generated content is written back to the same file this node points to',
    },
    {
      name: 'url',
      description: 'Current file url of the node; always read node.get first for the live url in case the title renamed it',
    },
    {
      name: 'doc',
      description: 'Nearest upstream teaching document node id for source context; "none" when there is no source document',
    },
  ],
  todoList: [
    'Load live state and the content-generation documentation: concurrently call task.list / node.get({{node}}) / userInfo.get; then call api.fileSpec.get("{{spec}}") and read its schema, guide, and validator contract; write the live data.url, viewer type, and key spec constraints into api.tmp. When {{doc}} is not "none", read that upstream teaching document once as source context; for classroom / superdoc with no source, follow parentId upward to the nearest doc with non-empty data.teaching.',
    'Generate and write in one pass: follow the spec guide and schema for {{spec}}, use {{doc}} as source context when available, and write the generated content back to the real file at the node\'s live data.url; do not create a new file or node and do not change the node url. For superdoc / classroom follow their file format contracts from the spec guide; if the node still has a placeholder title, write the concrete title into the file\'s own title field.',
    'Validate and fix: call api.fileSpec.validate({ id: "{{spec}}", node: "{{node}}" }) on the written file; if errors are non-empty, fix the file and validate again until errors are empty — at least one passing validation is required before delivery. Do not hand-write derived node caches such as data.exam; the canvas syncs them from the file.',
    'Read back and deliver: call api.node.get({{node}}) once more to confirm the live title, data.url, content summary / viewerMeta; flag every todo via task.update, check task.list, call task.submit, then call api.host.send with the actual read-back path, node id {{node}}, validation result, and a concise content summary (include delivery.files [{ path: <actual read-back data.url>, action: "updated" }]; if the target is a teaching doc use "@docs/{{node}}").',
  ],
}

const EXAMINER_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'exam-paper',
    name: 'Generate exam paper',
    description:
      'Create an exam from a teaching document: first read the document and question-type contract, then look up authoritative question types, then write the whole paper in one pass and self-check. If the document is empty, prefer a diagnostic paper; re-teaching or writing documents is not this exam round\'s job.',
    params: [
      { name: 'docId', description: 'Document node id serving as the exam basis' },
      {
        name: 'count',
        description: 'Total question count; used when objectiveCount / subjectiveCount are not given. Optional',
        default: 10,
      },
      {
        name: 'objectiveCount',
        description: 'Number of objective questions (single / multiple / truefalse combined); if given, follow it and do not guess from count; optional',
        optional: true,
        default: null,
      },
      {
        name: 'subjectiveCount',
        description: 'Number of subjective questions (fill / short combined); if given, follow it and do not guess from count; optional',
        optional: true,
        default: null,
      },
      {
        name: 'examKind',
        description: 'Exam type: quiz (in-class quiz) / test (short test) / exam (major exam); optional',
        default: 'test',
      },
      {
        name: 'level',
        description: 'Difficulty: easy / medium / hard / extreme; optional',
        default: 'medium',
      },
      {
        name: 'focus',
        description: 'Knowledge points or chapters to focus on; optional',
        default: 'Cover the document\'s core knowledge points and common pitfalls',
      },
      {
        name: 'language',
        description: 'Question language; optional',
        default: 'Chinese (zh-CN)',
      },
      {
        name: 'minutes',
        description: 'Time limit; optional; auto estimates from question count and difficulty (quiz is always 0)',
        default: 'auto',
      },
      {
        name: 'examId',
        description: 'Existing blank exam node id; omit when no node exists',
        default: 'new (create a new blank exam shell under docId when none exists)',
      },
    ],
    todoList: [
      'Single load: concurrently call task.list / node.list / node.get({{docId}}) / node.help("exam") / userInfo.get; await all, read the section structure and children of data.teaching, and read exam createFields/updateFields plus the question JSON contract; write only testable knowledge points and question contract into api.tmp — do not re-read the document',
      'Exam plan and verification: use "{{focus}}", {{objectiveCount}} objective + {{subjectiveCount}} subjective questions (use {{count}} total only when both are null), {{examKind}}, {{level}}, {{language}} to set question types / scores / coverage; if document is empty prefer a diagnostic paper, send ask once only when the scope cannot be determined; before searching browse existing file/source nodes under {{docId}}; use web.search({ need_content: true }) to look up authoritative real exam questions and standard question types, fetch only 1–2 selected URLs and read content, and for every source actually cited attach a child file node under {{docId}} (web page → fileKind:"web", url; downloadable resource → api.files.download to @files/sources/<safe filename> then fileKind:"local" with the actual path; reuse existing same-url nodes), write questions and answers into api.tmp first',
      'Write the paper in one pass: in the same code block compute minutes by actual question count (objectiveCount + subjectiveCount, or count if not given; auto estimates from count and difficulty, quiz always 0, non-quiz at least actual count × 2), when examId is new use node.create exam (title, parentId={{docId}}, data.examKind/level/minutes/questions), for an existing shell directly node.update; the id/kind returned by create is the assertion — never create then update in two steps',
      'Local self-check: do not rely on re-reading nodes; verify question type counts match objectiveCount / subjectiveCount (or total {{count}} when not given), every question has stem/answer/explanation/score, no duplicate questions, focus covers "{{focus}}", math formulas use LaTeX, geometry questions include complete SVG; fix only failed items, at most one correction then close',
      'Close and deliver: confirm all todos are flagged via task.list then task.submit, then use host.send to deliver exam id, paper name, question types, count, difficulty, and time limit; include delivery: { files: [{ path: "@docs/<exam node uuid>" (or its actual read-back .exam.xml file path), action: "created" }], sources: [] } and check receipt deliveryAccepted.attached; remind the learner to start answering, do not copy the whole paper into the chat',
    ],
  },
  {
    id: 'exam-grade',
    name: 'Grade exam',
    description:
      'Grade one submitted attempt and write explanations for wrong answers. Grading always uses the attemptId given by the instruction and never drifts to the latest attempt; modify only the evaluation layer, never the user\'s answer facts.',
    params: [
      { name: 'attemptId', description: 'Attempt record id to grade; must be passed exactly' },
      {
        name: 'standard',
        description: 'Grading standard; optional',
        default: 'Award by rubric: key steps correct earns points; do not go soft for effort, and do not nitpick to look strict',
      },
      {
        name: 'language',
        description: 'Language for comments and explanations; optional',
        default: 'Chinese (zh-CN)',
      },
    ],
    todoList: [
      'Single load: concurrently call task.list / exam.__help() / exam.read({ attemptId: {{attemptId}}, limit: 30 }) / node.list; await all, read questions, user answers, attempt status, and previous records; if the receipt has questionPage.nextOffset, continue exam.read with the same attemptId until all pages are read before grading; treat answers / inputs / dwell / blurs as read-only facts — never rewrite any character',
      'Handwritten answer orientation and cropping: only when the attempt has handwritten images — first rotateSheet to upright, then previewCrop with red-box preview (do not miss the stem, cut off formulas, or include adjacent questions), after confirmation cropAnswer and attach to the question; if no handwritten images skip, do not mechanically grade',
      'Record grades: for each question per "{{standard}}" give correct/score/maxScore/comment/userAnswer, write one exam.grade({ attemptId: {{attemptId}}, passed, summary, results }) call; each comment clearly states the scoring or point-loss reason, use agent as by, do not hand-write data files',
      'Wrong-answer explanations: exam.explain({ attemptId: {{attemptId}}, content }) write Markdown explanations, per question number explain "which step went wrong → correct approach → how to avoid next time", in {{language}}; explain only, do not change the user\'s answers',
      'Close and deliver: confirm all todos are flagged via task.list then task.submit, then use host.send to deliver total score, pass/fail, the 2–3 knowledge points most needing reinforcement, and where explanations are stored; include delivery.files for every doc/file node created or updated this round ({ path, action, note? } with `@docs/<nodeId>` for docs and the actual file path for files) and delivery.sources [] (never omit delivery when a node artifact exists; check receipt deliveryAccepted.attached); clearly state the graded target is {{attemptId}}',
    ],
  },
  FILE_CONTENT_WORKFLOW,
]

const DESIGNER_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'classroom',
    name: 'Generate classroom',
    description:
      'Design a teaching document into a 16:9 video-style classroom: first read the document and classroom contract, then write a director script with one focus per scene, and finally close with classroom.check. A classroom plays as continuous video, with no checkpoints or interactions requiring clicks to continue. Use when the user asks to "generate a classroom / classroom video / make this lesson playable".',
    params: [
      { name: 'docId', description: 'Teaching document node id serving as classroom basis, not the classroom shell; if only a classroom file node is available, walk parentId upward to the nearest doc' },
      {
        name: 'classroomId',
        description: 'Existing classroom file node id (kind:"file" + viewer:"classroom"); omit when no classroom exists',
        default: 'new (create a new classroom file node under the source document when none exists)',
      },
      {
        name: 'goal',
        description: 'Learning difficulty the classroom should solve; optional',
        default: 'Let the learner fully understand one knowledge point',
      },
      {
        name: 'sceneCount',
        description: 'Number of scenes; optional',
        default: 6,
      },
      {
        name: 'language',
        description: 'Language for subtitles and narration; optional',
        default: 'Chinese (zh-CN)',
      },
    ],
    todoList: [
      'Load: concurrently call task.list / node.get({{docId}}) / node.help("file") / userInfo.get; fetch classroom.schema() separately once (large object); classroom.components({ query }) select only 3–5, then fetch examples with { tag } for selected ones — do not pull everything; fetch verbs / animations / sounds once each; docId must be a real kind:"doc" document with non-empty data.teaching — if it equals the classroom shell/file node, walk parentId upward to the nearest doc and read that; if classroomId is not new, node.get it for data.url, then files.read existing XML; write contract and document summary into api.tmp; no repeated loading',
      'Director script: design 5–7 scenes for "{{goal}}", {{sceneCount}} scenes, {{language}} — scene 1 must introduce the classroom topic, purpose, and route; the last scene must summarize and explicitly say "this classroom ends here" — do not start directly or end abruptly; each scene has only 1 focus, ≥30% whitespace, and adjacent scenes use different layouts; 1–3 main components per scene, and before each speak line first use visual to reveal/expand/highlight what is being explained (if needed blocking:true or wait 300–600ms for the visual to settle); never speak first then pop up content; speak lines are one natural sentence each with no character-count limit (write naturally in the target language), visual actions choose only from verbs, data-anim only for scene transitions, total sound effects 3–8 for the whole lesson; classroom plays continuously — no checkpoints, quizzes, click-to-continue, or any interaction that blocks progress; bring every must-memorize list / formula table / definition list from the source document into the classroom item by item — do not delete items or downgrade, split scenes or use two columns if crowded; zero data-anim is legal — do not treat data-anim names as action.verb just to "have animation"; write script into api.tmp first, do not persist yet',
      'Write in one pass: in the same code block build the complete course → `const { xml } = await api.classroom.xml(course)`; first node.get the target: if a classroom file node exists, `files.write(its data.url, xml)` — do not create another directory from a template; only when classroomId is new, `files.write("@files/classrooms/<classroom name>.lesson.xml", xml)` and `node.create({ kind: "file", title, parentId: "{{docId}}", data: { fileKind: "local", url: "@files/classrooms/<classroom name>.lesson.xml", pathBound: true, viewer: "classroom" } })`; the filename is ultimately determined by the XML course.title, the canvas may rename it and sync node url/title — the top-level url in the write receipt is the authoritative renamed path (sync.renamed indicates whether it was renamed), use it for verification and delivery, not the write-time path; then immediately `classroom.check({ xml })`; never node.create("classroom")',
      'Fix from check receipt: only fix necessary XML fields for check errors / warnings (verb whitelist, element ids, data-hidden deadlocks, unknown sound names, scenes without animation), at most one files.write + one check; do not rewrite the whole thing or re-read the whole document',
      'Close and deliver: confirm all todos are flagged via task.list then task.submit, then use host.send to deliver classroom file node id, title, scene count, actual XML path after reading back, opening/closing lines, and sources; include delivery: { files: [{ path: <settled XML data.url>, action: "created" (use "updated" if overwriting an existing classroom file node) }], sources: [{ title, url }] } (sources: [] when none) and check receipt deliveryAccepted.attached; state this is a continuously playing video-style classroom with no grading and no click-to-continue, exportable as MP4',
    ],
  },
  {
    id: 'superdoc',
    name: 'Generate super document',
    description:
      'Turn a knowledge point, experiment, or visualization idea into a self-contained interactive HTML super document; use when the user asks for "a super lab / operable demo / interactive simulation / generate a super document". Not an ordinary handout — the artifact must be clickable, editable, and show feedback.',
    params: [
      {
        name: 'topic',
        description: 'Topic the super document should demonstrate / verify',
      },
      {
        name: 'docId',
        description: 'Host target node id; omit when there is no host target',
        default: 'new (create separately when no host target exists; still must be openable)',
      },
      {
        name: 'superdocId',
        description: 'Existing super document file node id; omit when no shell exists',
        default: 'new (create a new super document file node when none exists)',
      },
      {
        name: 'goal',
        description: 'What the user should observe / learn after playing; optional',
        default: 'Let the learner operate hands-on and observe patterns',
      },
      {
        name: 'language',
        description: 'UI copy language; optional',
        default: 'Chinese (zh-CN)',
      },
    ],
    todoList: [
      'Single load: concurrently call task.list / node.list / node.help("file") / method.list() / userInfo.get; component signature queries (design.component.list) belong to the next step: await them separately right after this batch; when docId is not new, node.get({{docId}}) once more for context; when superdocId is not new, node.get it for url, then files.read existing HTML; await all, read the file node fields with viewer=superdoc, theme variables, character limit, and existing functions; record only what is needed this time, write conclusions into api.tmp',
      'Optional component load + interaction design and verification: first check whether api.design exists: if so, separately await design.component.list() for components needed this time, otherwise skip without retry; then around "{{topic}}" decide "what the user presses, what changes, what feedback they see, what pattern they verify"; when real data or scientific laws are needed first browse existing file/source nodes under {{docId}} then verify with web.search({ need_content: true }), fetch 1–2 and read content, and attach every actually cited source as a child file node under {{docId}} (web → fileKind:"web", url; downloadable → api.files.download to @files/sources/<safe filename> then fileKind:"local" with actual path; reuse same-url existing nodes); arrange the UI in operation order, make state changes visible, do not pile up decoration; write script and data into api.tmp first',
      'Write in one pass: first method.create to save complex calculation functions, then assemble complete self-contained HTML (≤120000 chars, no external http/https resources, html/body/main container use var(--color-paper)/var(--color-sunken)/var(--color-card) to follow theme; every other color must be derived from host theme tokens via var(--color-*) or color-mix(), never hard-code hex/rgb/named colors; `<head>` must include `<meta name="unyra-viewer" content="superdoc">`); when superdocId is new first files.write("@files/superdocs/<topic>.html", html), then node.create({ kind: "file", title, parentId: "{{docId}}", data: { fileKind: "local", url: "@files/superdocs/<topic>.html", pathBound: true, viewer: "superdoc" } }); for an existing file node directly files.write its url; never node.create("superdoc")',
      'Local self-check: do not re-read via node.get; verify html is non-empty, length ≤120000, no external links, viewer meta present, theme variables complete, buttons only call api.method.call / api.node with existing functions, initial state is interactive; fix only failed items, at most one correction then close',
      'Close and deliver: confirm all todos are flagged via task.list then task.submit, then use host.send to deliver super document file node id, title, HTML path, how to play (2–3 steps), and reference sources; include delivery: { files: [{ path: <settled HTML data.url>, action: "created" (use "updated" if overwriting an existing file node) }], sources: [{ title, url }] } (sources: [] when none) and check receipt deliveryAccepted.attached; state it is an interactive HTML file, not a static handout',
    ],
  },
  FILE_CONTENT_WORKFLOW,
]

const BUILTIN_WORKFLOWS: Partial<Record<AgentProfileId, WorkflowDefinition[]>> = {
  tutor: TUTOR_WORKFLOWS,
  dispatcher: DISPATCHER_WORKFLOWS,
  examiner: EXAMINER_WORKFLOWS,
  designer: DESIGNER_WORKFLOWS,
}

/* ---------- workflows owned by the Agent entity ---------- */

/** The registry depends only on the profile table, avoiding pulling the whole AgentSettings in and forming a cycle */
export interface WorkflowSettingsLike {
  profiles?: Record<string, AgentProfile | undefined>
}

/**
 * One Agent's built-in workflow plane: determined by its base role (external agents reuse the
 * same one). Built-in definitions are read-only, no longer enter a global table, and need no
 * claiming.
 */
export function builtinWorkflowsOfVoice(voice: AgentProfileId): WorkflowDefinition[] {
  return (BUILTIN_WORKFLOWS[voice] ?? [])
    .map((w) => normalizeWorkflowDefinition(w))
    .filter((w): w is WorkflowDefinition => !!w)
}

/** All workflows currently held by (and indexable by the dispatcher for) one Agent: built-in + entity-owned */
export function workflowsOfAgent(settings: WorkflowSettingsLike, agentId: string): WorkflowDefinition[] {
  const profile = settings.profiles?.[agentId]
  const voice = baseVoiceOfAgent(agentId, profile)
  // External Agents start blank on creation: they do not inherit the base role's built-in workflows such as tutor, keeping only what they create themselves
  const builtin = !isBuiltinAgentId(agentId) ? [] : builtinWorkflowsOfVoice(voice)
  const own = normalizeWorkflowDefinitions(profile?.workflowDefs)
  const byId = new Map(builtin.map((w) => [w.id, w]))
  for (const def of own) byId.set(def.id, def)
  return [...byId.values()]
}

export function findWorkflowOfAgent(
  settings: WorkflowSettingsLike,
  agentId: string,
  id: string,
): WorkflowDefinition | null {
  const wanted = id.trim()
  if (!wanted) return null
  return workflowsOfAgent(settings, agentId).find((w) => w.id === wanted) ?? null
}

/** Entity-owned workflows (excluding the built-in plane), for the settings page to edit / delete */
export function ownWorkflowsOfAgent(settings: WorkflowSettingsLike, agentId: string): WorkflowDefinition[] {
  return normalizeWorkflowDefinitions(settings.profiles?.[agentId]?.workflowDefs)
}

/** Agent ids participating in the index: built-in roles first, external entities after by profile key */
export function registeredAgentIds(settings: WorkflowSettingsLike): string[] {
  const out: string[] = [...AGENT_ROLE_IDS]
  for (const id of Object.keys(settings.profiles ?? {})) {
    if (!out.includes(id)) out.push(id)
  }
  return out
}

export interface WorkflowIndexEntry {
  definition: WorkflowDefinition
  /** The Agent entity holding this workflow */
  agentId: string
}

/**
 * Content dispatcher's workflow index: workflows hang on Agent entities; after settings load,
 * they are registered per entity, building an "workflow → holder" lookup table by id. There
 * is no claiming and no global ownership: one id is held by the Agent registered first
 * (built-in role order comes first); later registrations do not overwrite already indexed
 * entries.
 */
const dispatcherIndexes = new WeakMap<object, Map<string, WorkflowIndexEntry>>()

export function workflowDispatcherIndex(settings: WorkflowSettingsLike): Map<string, WorkflowIndexEntry> {
  const cached = dispatcherIndexes.get(settings as object)
  if (cached) return cached
  const index = new Map<string, WorkflowIndexEntry>()
  for (const agentId of registeredAgentIds(settings)) {
    for (const definition of workflowsOfAgent(settings, agentId)) {
      if (!index.has(definition.id)) index.set(definition.id, { definition, agentId })
    }
  }
  dispatcherIndexes.set(settings as object, index)
  return index
}

/** External trigger finds the handling Agent by index; returns null when unregistered */
export function agentOwningWorkflow(settings: WorkflowSettingsLike, workflowId: string): string | null {
  const wanted = workflowId.trim()
  if (!wanted) return null
  return workflowDispatcherIndex(settings).get(wanted)?.agentId ?? null
}
