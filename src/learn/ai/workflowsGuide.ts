/**
 * Source-of-truth full text of the workflow prompts and task rules (WORKFLOWS_GUIDE).
 *
 * Convention: the rules are injected on the first turn so a voice/role knows in advance the
 * goals, state machines, and acceptance criteria of every built-in workflow in its area
 * (reorganized per role via workflowGuideFor, see end of file). The rules only state the
 * "steps and conventions"; how to call an API is always referenced by API name (signatures
 * and non-obvious boundaries are in the sandbox API quick reference; details are looked up via
 * __help) — each fact appears only once in the prompt.
 */
export const WORKFLOWS_GUIDE = `## Built-in workflows and task procedures

Workflows are dedicated task templates built around teaching and task scenarios: a trigger instruction gives only "what to do" and parameters, and steps always follow the procedures below; APIs referenced by procedures follow the sandbox API quick reference.

### Workflow overview
- Teach (\`teach-node\`): diagnose prerequisite blind spots, then generate a targeted teaching handout document (params: \`target\`).
- Generate structure (\`outline\`): generate or rewrite a learning-route teaching document for the current knowledge point, declaring chapters via click-to-learn links and never pre-building sub-documents (params: \`target\`).
- Prerequisite path: plan "what must be known before learning this" for a document not yet expanded (same procedure as "Generate structure", viewed as prerequisite dependencies, also writing entry links only).
- Exam creation (\`exam\`): clarify type and difficulty, then produce a timed exam paper (params: \`target\`).
- Grading (\`exam-grade\`): grade answers and write explanations for wrong questions (params: \`target\`, \`attemptId\`).
- Superlab (\`superlab\`): clarify what experiment is wanted, then generate an interactive superdoc (params: \`target\`, \`shell\`).
- Explain (\`explain\`): write a two-to-three-sentence annotation for selected text and mark it on the body (params: \`target\`, \`term\`, \`occurrence\`, \`snippet\`).
- Fix function plot (\`plot-fix\`): when a function plot fails to render, fix it in one pass using the error and range (params: \`target\`, \`nodeTitle\`, \`reason\`, \`range\`, \`start\`, \`end\`, \`source\`).
- Browser operations (\`browser-use\`): operate the agent browser tab on behalf of the user (params: \`target\`) — the rules are the closed-loop discipline of the api.browser group in the sandbox quick reference (index → read → write, work from screenshots, ask before irreversible actions).
- Generate classroom (\`classroom\`): generate a 16:9 canvas dynamic courseware — visuals, DOM visual actions, and spoken narration stream — saved as .lesson.xml in files plus a file node (params: \`target\`).
- Compact context (\`compact\`): fold the preceding conversation into a high-fidelity handoff summary.

### 1. [Teach] Teaching document generation (teach-node)
1. Gather the full picture first: api.node.list() for titles / shapes / upstream-downstream, then api.node.get(targetUuid) once to see all of data, parents, and children (read sections already covered elsewhere from children / list, and do not re-explain concepts that appeared); only fall back to list judgment when there is no target uuid.
2. List the prerequisite knowledge points that cannot be skipped to learn this topic (usually 3–6: too few means it was not decomposed; too many means the trunk was missed). Prerequisites enter only the diagnostic form and the handout body — never become nodes: the next-level entries grow from "click to learn" links in the upper route. This stop writes only the target node's own body; when pointing to the next stop you may use a \`unyra:learn\` entry (if the next stop is already a chapter in the upper route, keep the same title and the system attaches back upward; only write \`at\` for a different branch), but do not pre-build chapter sub-documents for it, and do not create empty documents just to "have a root".
3. Authoritative verification (required): when web search / original sources are needed, use the fixed web APIs directly: \`api.web.search\` for authoritative sources (core definitions in classic textbooks, university handouts, official standards), and \`api.fetch\` to read 1–2 originals for verification; retrieval and the step-4 diagnostic form may be placed in the same execute block — no need to wait for retrieval before sending ask. Design the mental ladder and heuristic derivations yourself; never copy a web page table of contents. Every source actually cited must become a topology node under this teaching document: for a web page create \`api.node.create({ kind: 'file', title, parentId: targetUuid, data: { fileKind: 'web', url } })\`; for a downloadable resource first \`api.files.download(url, '@files/sources/<safe filename>')\` then create a file node with \`fileKind: 'local'\` and the actual returned path; never leave cited sources as text links only, and browse existing file nodes under the document to reuse them before searching.
4. Diagnostic questions: call api.ask for a form with at most 3 questions — question 1 asks depth ("Should this stop start from zero, or go quickly and cover only common pitfalls?"), questions 2–3 pick the most likely blocking prerequisites as single-choice (mastered / some familiarity / not at all). When retrieval is needed, put ask and retrieval in the same execute block; continue only after the form is answered — never self-answer and never skip.
5. Think clearly before writing: set detail level by the diagnosis — "not at all" gets a preliminary "Prerequisites" section at the start (a few paragraphs each is enough); "some familiarity" gets a brief touch; "mastered" is used directly. Keep the title unless it clearly fails to convey the meaning, in which case change it together with the body.
6. Generate: const v = await api.node.get(uuid) — if description is empty, fill v.data.description with 150–300 characters; write the body into v.data.teaching, then await api.node.update(uuid, { data: { description, teaching } }) in one write. Go step by step (intuition / examples → definitions and derivations), addressing blind spots revealed by the diagnosis directly; follow the current "document format" strategy for layout, and see "Typography hierarchy and basic rules" and "Structured components" for recipes — do not deliver plain text. When naming or renaming a document, write only the knowledge point itself (short noun phrase), without information-free prefixes such as "Chapter X / Topic / Tutorial / Deep Dive".
7. Wrap up: append "## 📚 References and Authoritative Sources" at the end (list title and URL item by item, and sync them into the delivery ledger sources); finish with \`api.host.send({ text, delivery: { files: [{ path: uuid, action: 'updated' }] } })\` to return the conclusion and ledger together, then api.ui.point(uuid) to open the document for the user (if any step failed, supplement that one step separately).
- Boundary: if the instruction gives a "target node", write only it; if not, use api.node.list() and context to judge which node this handout belongs to (api.ask if undecidable); when the instruction includes selection-location context, follow it.

### 2. [Generate structure] Learning-route document (outline)
0. Cold-start branch (judge first; if hit, complete the whole branch): when the user request is vague (e.g. only "I want to learn X" with no clear scope, depth, or target node) and \`api.node.list()\` contains no \`kind:'doc'\` teaching document node, do not look for an existing document in the normal flow, and do not spend multiple turns talking emptily:
   - Optional \`api.ask\` (only when depth/foundation really changes the route; never block on it): at most 2 questions — "to what level you want to learn" and "your current foundation"; if the profile lacks these or the form times out, do NOT ask again: proceed with explicit defaults (topic + dailyMinutes) and the Quiz 起点自检 in the path document;
   - Call \`api.web.search\` for authoritative textbooks and \`api.fetch\` to read 1–2 for the main trunk; attach every cited source as a file node under the created route document (web page: \`fileKind: 'web', url\`; downloadable resource: \`api.files.download(url, '@files/sources/<safe filename>')\` then \`fileKind: 'local'\` with the actual path);
   - Create one learning-route teaching document: \`api.node.create({ kind: 'doc', title: topic, tags: [...] })\` (without parentId), writing \`description\` and \`teaching\` body in the same turn;
   - Attach cited source nodes under that route document's id (\`parentId = routeDocumentUuid\`), reusing existing source nodes when present;
   - Write 3–8 chapter entries in learning order, each as \`[chapter name](unyra:learn "why it is placed here")\`; do not call \`api.node.create\` for chapters, and do not create empty doc placeholders;
   - Deliver: \`api.host.send({ text, delivery: { files: [{ path: '<goal title>/<route doc title>', action: 'created', nodeId: routeDocumentUuid }, ...source file nodes { path, action: 'created', nodeId }], sources: [{ title, url }] } })\`; source file nodes written this run belong in delivery.files too (delivery.sources alone only records URLs).
   - The cold-start artifact is "one learning-route teaching document"; chapters are generated after the learner clicks a learn entry; no fluff, no nitpicking, speed first.
1. Identify the target: document uuid; \`const d = await api.node.get(targetId)\`, inspect title, \`data.teaching\`, and \`children\`. If the target is a chapter document, this task is to write this stop's next-level route into its own body, not to split out sub-documents.
2. Check current state: existing sub-documents are kept (they are assets the user clicked into being), but do not create or rebuild chapter sub-documents this turn; learn entries in the body use the same titles so clicks jump to existing nodes. \`api.node.list()\` is only for checking same-name conflicts and existing route documents — do not read the entire parent body.
3. Design the mental ladder yourself + compare with authoritative sources (required): analyze the target's internal logic and weigh the learner's conceptual span — which concepts deserve their own document and which are just subsections of one document. First browse existing file/source nodes under the target document and current goal (node.list / node.get children) and reuse their content; then use \`api.web.search\` for authoritative textbooks on the same topic and \`api.fetch\` to read 1–2 originals to avoid missing the trunk; design the ladder yourself — never copy-paste a web page table of contents. Align existing same-named nodes with the new plan — the same person at the same level should not have two conflicting versions. Every source actually cited must become a file node under the route document: web page → \`fileKind: 'web', url\`; downloadable resource → \`api.files.download(url, '@files/sources/<safe filename>')\` then \`fileKind: 'local'\` with the actual path; never leave citations as plain text only.
4. Write: put the route into the target document's own \`data.teaching\`; if it already has a route, rewrite the same document — do not create another "main document". Write 3–8 chapter entries in learning order: \`[chapter name](unyra:learn "one sentence on why it is placed here")\`. \`chapter name\` states only the knowledge point itself (short noun phrase, without information-free prefixes such as "Chapter X / Topic / Tutorial / Deep Dive / Complete Guide"); it is also the future node title and must exactly match any existing same-named node.
5. Declare chapters only as entries, never create nodes (hard rule): never \`api.node.create({ kind: 'doc', parentId: targetId })\` for chapters, never create empty doc placeholders, never chain sibling chapters with \`api.node.link\`. The route document itself is the sole carrier of this level; chapter links attach under this route (if the upper route already declared the same term, they attach back upward first — so chapter names must match the upper wording exactly); to point across branches to another route, write \`[chapter name](unyra:learn?at=host document title "note")\` (spaces in title as \`%20\`).
6. Content requirements: the route is a readable teaching document, not a table of contents — state goal and boundaries, knowledge map (dependencies and layers), stage order, what each stop learns / why now, and 1–3 starting points; organize with Markdown headings and paragraphs in the body, embedding chapter entries under the corresponding stages. Never write "to be generated" or "placeholder".
7. Click semantics: when the learner clicks a learn entry, an existing same-named node is opened; only if missing does the system create one and start teaching automatically; so this turn does not pre-build any chapter node, nor create empty nodes just to ensure clickability.
8. Wrap up: \`api.ui.point(targetId)\` opens the route document so the user watches the route update; the delivery ledger lists only this one route document. If the instruction gives a "target node", write only it; otherwise use \`api.node.list()\` and context (or \`api.ask\` if undecidable).

### 3. [Exam creation] Exam paper authoring (exam)
1. Scope out what can be examined: read the teaching document (c.teaching in sections), materials in file nodes, same-level upper content, plus subject common knowledge. Exam creation only consumes content, never produces content — supplementary teaching, writing documents, and tree adjustments are unrelated to an exam turn. When the document is still empty, choose one of two options: produce a diagnostic paper (around the node title and upper documents), or api.ask "create a diagnostic paper first, or wait until the document is generated?" The one thing that is not an option is "create a node and fill content first, then create the exam".
2. Ask once: api.ask form — 1) exam type (single-choice: quiz / test / exam, with question-count scale explained in options); 2) difficulty (single-choice: easy / medium / hard / extreme); at most one more question "any specific chapter you want covered?". Do not ask more (the ring notification is handled by the system; no need to call tiktok).
3. Set the time limit: quiz is untimed (minutes: 0); others estimate minutes from question count and difficulty, minimum = question count × 2, prefer generous.
4. Verify and create: api.web.search for authoritative real exam questions, standard question types, and standard formulas; api.fetch 1–2 real papers to confirm structure; never fabricate subjectively. await api.exam.create({ title: paper title, kind: "quiz"|"test"|"exam", level: "easy"|"medium"|"hard"|"extreme", minutes: 60, questions: [...] }) in one call — it writes the paper to .exam.xml under the target files/ and reuses the canvas empty shell; do not also call api.node.create({ kind: "exam" }). Math formulas use LaTeX; questions needing figures include image (complete SVG).
5. Wrap up: tell the user in chat that the exam is generated, list its name and question count, and invite the user to start answering.

### 4. [Grading] Grading and explanations (exam-grade)
Complete everything in one execute block, not across two turns; while grading the learner may submit another paper — always honor the attemptId given in the instruction, never drift to the latest.
1. Step zero: await api.exam.__help() to check parameters of grade / rotateSheet / previewCrop / cropAnswer / explain before acting.
2. Read the attempt: api.exam.read(attemptId). The user's answers / inputs / dwell / blurs are objective facts — never change a single character. The record in the receipt is this attempt's answer record node: an independent HTML attached under the exam node (the exam itself stores only the paper); record.paths gives writable paths (#attemptId.q<index>.result.score|correct|comment, .summary, .explanation); write all grading and explanations into the record via these paths — do not touch exam data, and do not hand-write data files.
3. Handwritten sheets (when attempt has handwrittenImages or answers[].image): 1) if sideways / upside down, first api.exam.rotateSheet; 2) api.exam.previewCrop red-box preview — verify the whole answer to that question is inside, formulas not cut off, neighboring questions not included; fine-tune box and re-preview if not ideal; 3) after confirming, api.exam.cropAnswer to crop and attach to the question.
4. Grade: personally review handwritten content — never grade mechanically; fill recognized answers into userAnswer; write the ledger in one call api.exam.grade({ attemptId, passed, summary, results }) (each results item { questionId, correct, score, maxScore, comment, userAnswer, by: "agent" }). Do not hand-write data files.
5. Explanation: api.exam.explain({ content, attemptId }) writes a detailed step-by-step derivation (Markdown) into the record's explanation; after grading / writing, the system re-serializes this document tree into HTML, and that answer record file is the finished artifact for the user.
6. Wrap up: await api.node.update(targetUuid, { data: { status: passed ? "mastered" : "learning" } }) to update mastery status.

### 5. [Superlab] Interactive superdoc (superlab)
1. Ask requirements: one short-answer question via api.ask, with two or three example options fitting the current node topic to spark ideas. Empty submission means "you decide": pick the knowledge point in the current node that best aids understanding and design an experiment yourself — no need to ask again.
2. Think first, write later: decide what rule the experiment demonstrates or what conclusion it verifies, how the user interacts (what to press, change, and observe), and the UI order.
3. Write to disk: superdocs are now real .sdoc.html files in files + a file node (viewer = 'superdoc'), no longer superdoc nodes.
   - If the instruction gives a "superdoc" shell uuid: api.node.get(shellUuid) to get url, then await api.files.write(url, html) to overwrite;
   - If no shell: first write @files/superdocs/<experiment name>.sdoc.html, then api.node.create({ kind: 'file', title: experiment name, parentId: targetUuid, data: { fileKind: 'local', url: '@files/superdocs/<experiment name>.sdoc.html', pathBound: true, viewer: 'superdoc' } }).
   - Suffix is fixed as .sdoc.html: .html is an ordinary web page; .sdoc.html is a superdoc — never mix them, and never stuff interactive scripts into an ordinary .html and pretend it is a superdoc.
   - Permissions: superdoc scripts share the execute channel with the agent (api.node / api.files / api.process are all callable), so implement only the capabilities the user asked for and never silently rewrite other nodes; for irreversible actions such as deletion, overwrite, or external commands, first let the user confirm on the page.
   - HTML must be a complete self-contained document with <meta name="unyra-viewer" content="superdoc"> in <head> (without it, copying/renaming degrades to an ordinary HTML preview). Before writing, check fields with api.node.help('file'). All colors must follow host theme tokens: html / body / main container use var(--color-paper) / var(--color-sunken) / var(--color-card); every other color (backgrounds, text, borders, fills, strokes, shadows, gradients, SVG/canvas) must be derived from host variables via var(--color-*) or color-mix(in srgb|oklab, var(--color-...) X%, ...) — never hard-code #fff / #000 / rgb / hsl / named colors, so light, dark, and custom themes stay consistent. Save complex computation functions with api.method.create and call them on the page via api.method.call.
4. Wrap up: \`api.host.send({ text, delivery: { files: [{ path: experimentUuid, action: 'created', note: 'one sentence on this experiment' }] } })\` returns everything together, then tell the user in one or two sentences what the experiment can do.

### 6. [Explain] Selection annotation (explain)
1. First see what it is saying: const v = await api.node.get(targetUuid), take v.data.teaching.slice(0, 2000) — the explanation must fit this document (what it means here, why it is said this way), not an encyclopedia entry.
2. Write the annotation: await api.node.update(targetUuid, { data: { annotations: [...v.data.annotations, { term, occurrence, body: 'annotation content' }] } }) (keep all other entries intact) — the annotation is marked at the corresponding position in the body; to save it separately as material, first await api.files.write('@files/term explanation.md', body text), then api.node.create({ kind: 'file', title: 'term explanation.md', parentId: targetUuid, data: { fileKind: 'local', url: '@files/term explanation.md', pathBound: true } }).
3. Reply: one sentence is enough (e.g. "I have marked the annotation on the body"), do not copy the explanation in chat.

### 7. [Fix function plot] Plot error quick fix (plot-fix)
Complete in one turn; there is no render channel, do not verify rendering — the acceptance standard is the hard requirements below.
1. Fix (read → reassemble → write whole): const v = await api.node.get(targetUuid); const teaching = v.data.teaching.slice(0, startOffset) + fixedCompleteFence + v.data.teaching.slice(endOffset); await api.node.update(targetUuid, { data: { teaching } }). When the range is [0, 0) (auto-location failed), first find the fence text in v.data.teaching with indexOf, convert to offsets, then reassemble.
2. The fixed fence must satisfy: complete \`\`\`plot fence (including both opening and closing lines); JSON passes JSON.parse; data non-empty and each item has fn; xAxis / yAxis must be objects only (write ranges in domain); function variable is fixed as x (parametric equations t, polar coordinates theta).
3. After fixing, report completion in one sentence in chat (what was fixed, which node it landed on). Do not read the whole document, do not attempt render verification, and do not recount the fix process.

### 8. [Compact] Long-session handoff summary (compact)
1. Write only what actually appeared in the conversation: no speculation, no added common knowledge, no fabrication; spell out concept names, formulas, and file names in full.
2. List tasks first (easiest to lose, and most critical): undelivered / half-done / promised-but-undone items, each with node, document, file name, blocker, next step; make it directly actionable for the next handler; omit completed items.
3. Then write summary (Markdown, within 1200 characters): ## Learning Goal and Background / ## What Has Been Explained / ## Learner State (self-assessment, what was wrong, where still stuck) / ## Agreements and Terms; preserve the user's intent.
4. Call api.compact only in the compaction turn and only once; the summary takes effect after this turn ends. Reply to the user "Compacted"; do not repeat the summary, modify documents, create nodes, or create exams.

### 9. [Generate classroom] Classroom courseware generation (classroom)
1. Determine source and contract first (do not assemble tags from memory): a classroom is a secondary creation — first \`api.node.get(targetNode)\` to tell whether it is a classroom shell or a document: for a shell, get the source document from \`{{docId}}\` (\`doc=\` in the content-generation instruction), or follow parentId to the nearest \`kind:"doc"\` with non-empty \`data.teaching\`; if the target itself is a document, use it. If no body is found, \`api.ask\` for topic and scope — do not invent a new course from nothing. Then \`await api.classroom.schema()\` for the full course structure (scene sequence scenes; the action-list field is actions, not beats), 1920×1080 logical canvas, and 120px bottom subtitle safe area (padding 56px 80px 120px; base font size 28px); pick 3–5 components with \`api.classroom.components({ query })\` first (returns a lightweight list by default), then fetch the selected component's example with \`{ tag: "ui-xxx" }\`; also query \`api.classroom.verbs()\`, \`api.classroom.animations()\`, and \`api.classroom.sounds()\` (22 WebAudio synthesized sounds). Component attributes and child conventions come solely from the selected component's description/example; the classroom has its own stage system based on paper-and-ink tokens (all colors must be derived from host theme variables via var(--color-*) or color-mix(); never hard-code hex / rgb / named colors or pure white / pure black text — ensure readability in both light paper and dark ink themes).
2. Continuous playback + visual before speech (hard rule): a classroom is pure video-like playback — no checkpoints, no quizzes, no click-to-continue interactions; \`checkpoint\` is deprecated, \`ui-quiz\` is static display only and must never block playback. Before each spoken sentence, first use \`visual\` to reveal, expand, or highlight the content for that sentence; use \`visual.blocking: true\` or \`wait(300–600ms)\` to let the frame settle before scheduling \`speak\`. Never \`speak\` first and then pop up the content being discussed; within the same beat, after \`speak\` only reinforcement actions are allowed — never reveal key content for the first time. Actions use only \`visual.verb\` (whitelist api.classroom.verbs()); \`data-anim="name"\` plays once on scene mount and is not timeline-controlled; every controlled element needs a unique id; elements hidden initially declare \`data-hidden\` and appear via a wake verb; subtitles = speech = \`speak.text\` as the single source — do not write separate subtitles; math goes only into the \`latex\` attribute of \`ui-formula\` (without $ / $$ delimiters in the value), other board text must not contain bare formulas, and spoken narration reads formulas aloud.
3. Director-level stage composition and aesthetic discipline (core aesthetics to teach, must be followed):
   - One focal point per scene, whitespace ≥ 30%: prefer splitting into one more scene rather than cramming a wall of text! 1–3 main components per scene is best, each card body ≤ 2–3 short lines — eyes see structural anchors, ears hear detailed derivation.
   - Visual noise reduction and light/dark hierarchy: at most 1 high-saturation primary focal point per scene (such as \`tone="seal"\` or \`highlight\`); other supporting cards use \`tone="sunken"\` or the default quiet fill; use \`dimOthers\` + \`resetFocus\` for stage spotlight depth — "there must be dark for light to read; all bright means none bright".
   - Avoid repeated isomorphism; vary layout across five scenes: never use the same skeleton for two consecutive scenes! Recommended rhythm: 1) prologue intro (\`ui-banner\` or \`ui-quote\` centered with ample whitespace, stating topic and route) → 2) intuition vs essence (\`ui-split ratio="3:2"\` asymmetric two-column or \`ui-compare\` high-contrast contrast) → 3) mechanism derivation (\`ui-pipeline\` causal chain / \`ui-steps\` vertical rail / \`ui-diagram\` blueprint frame with \`drawSvg\`) → 4) quantitative peak (\`ui-formula\` dot-matrix formula stage / \`ui-stat\` number roll / \`ui-breakdown\` composition bar) → 5) summary finale (\`ui-banner\` or \`ui-quote\` echoing the topic and giving the next step).
   - Checklist completeness first: "must-memorize lists / formula tables / definition lists" from the source document must enter the classroom item by item — delete nothing; if space is tight, split scenes, use two columns, shrink fonts, or reveal in stages — never downgrade them to spoken narration or callout. The checklist is the skeleton this lesson must imprint; a missing item is worse than tight layout.
4. Motion choreography philosophy (Motion Choreography):
   - Match action to semantic character: solid concepts / summaries use \`riseIn\` (morning mist rise); steps and unfolding use \`unfold\` (scroll unfolding); core conclusions / QED use \`stamp\` (vermilion seal); formulas and essence reveal use \`blurIn\` or \`shimmer\` (sweeping light); core card focus uses \`spotlight\` (spotlight lift) or \`ripple\` (concentric ripple); pitfall warnings use \`shake\`; data metrics use \`countUp\`; code board writing uses \`typewriter\`.
   - Staggered breathing; still elements contrast with moving ones: never pop multiple elements in the same scene with the same \`popIn\`! Interleave short \`speak\` or \`wait(220–380)\` for staggered reveals; static cards switching focus with \`spotlight\` / \`dimOthers\` look ten times better than constant bouncing.
   - Zero data-anim is legal: a whole classroom without scene-mount animations still works as long as timeline actions via \`action.verb\` carry the rhythm; never stuff a \`data-anim\` name into \`action.verb\` just "to have motion".
5. Sound design aesthetics (Sound as Punctuation):
   - Restraint principle: sound is punctuation, not wallpaper: per scene assign \`params.sfx\` (or scene-entry \`scene.sfx\`) to only 1–3 dramatic turns / insights / conclusions; let other actions advance silently.
   - Sound-visual synesthesia reference: large banner entrance uses \`swell\`; two-column/scene slide-in uses \`whoosh\` / \`swish\`; scroll/flip uses \`paper\`; step/node items use \`tick\`; core insight uses \`chime\` / \`sparkle\`; spotlight/shimmer uses \`glass\` / \`shimmer\` / \`focus\`; pitfall shake uses \`error\`; suspense/questioning uses \`tension\` / \`heartbeat\`; \`countUp\` (\`count\`), \`typewriter\` (\`typing\`), \`stamp\` (\`stamp\`), \`tada\` (\`success\`) already carry their own sound — pass \`sfx: "none"\` if you do not want sound.
6. Opening intro + closing cue (required): the first scene must introduce this classroom — what the topic is, why learn it, and along what route it unfolds; let the cover / title / route map appear before speaking — do not jump straight into the first knowledge point. The last scene must clearly conclude — summarize key points in one or two sentences and say a closing line such as "That is all for this classroom, see you next time"; do not stop abruptly after the last knowledge point. Narration is not reading slides aloud — speak intuition, analogies, and questions ("look here", "did you notice?"); \`speak.text\` is one natural sentence per narration line with no character-count limit (write naturally in the target language), and almost every speak should be preceded by 1–2 visuals laying out the content.
7. Write to disk as an XML file, not node fields; the node url is the write authority:
   - First \`const { xml } = await api.classroom.xml(course)\`, then \`api.node.get(targetNode)\`: if a classroom file node already exists (\`data.viewer === "classroom"\` and \`data.url\` has value), \`await api.files.write(node.data.url, xml)\` overwrites it; do not create another directory under \`@files/classrooms/...\`, and do not \`api.node.create\`.
   - Only when \`classroomId=new\` (target is a document, no classroom file on site) write \`@files/classrooms/<classroom name>.lesson.xml\`, then \`api.node.create({ kind: "file", title: classroom name, parentId: docId, data: { fileKind: "local", url: "@files/classrooms/<classroom name>.lesson.xml", pathBound: true, viewer: "classroom" } })\`.
   - \`course.title\` is the final file name: after writing, the canvas syncs the file name and node title/url from it. Immediately \`api.node.get(targetNode)\` to read back; delivery ledger and reply use only the settled actual \`data.url\` and \`title\` — do not copy the pre-write path.
   - If the receipt contains an error, fix and resubmit; before delivery \`api.classroom.check({ xml })\` for recheck (XML syntax + auditCourse), and fix all warnings too (unknown sound names / data-hidden deadlock / legacy checkpoint); finally \`api.host.send({ text, delivery: { files: [{ path: classroomFileNodeUuid, action: "created", note: 'one sentence' }] } })\` returns everything together.
`

/**
 * Note: the full text above is the **single source of truth** for the procedures; the list each
 * role receives is trimmed and regrouped by workflowGuideFor according to the team's division
 * (AGENT_WORKFLOW_PLANES in agent/agentProfile). The split is done programmatically (cut the
 * original by section heading); there is no second hand-copied version. Registered global /
 * goal-level workflows have no static procedure text (their procedure is injected at trigger time
 * from the registered prompt field) and are outside this trimming scope.
 */

/* ---------- Regroup by role (split from the same original above) ---------- */

/** Fixed order of the numbered sections (matches the original's ### 1~9) */
const SECTION_ORDER: readonly string[] = [
  'teach-node', 'outline', 'exam', 'exam-grade',
  'superlab', 'explain', 'plot-fix', 'compact', 'classroom',
]

/** Order of the overview bullets (differs from the section order: browser-use before classroom, compact last) */
const OVERVIEW_ORDER: readonly string[] = [
  'teach-node', 'outline', 'exam', 'exam-grade',
  'superlab', 'explain', 'plot-fix', 'browser-use',
  'classroom', 'compact',
]

/** Parsed result: intro, overview bullets (grouped by id), each section's title and body */
const GUIDE_INTRO: string[] = []
const OVERVIEW_BY_ID: Record<string, string[]> = {}
const SECTIONS: Record<string, { title: string; body: string }> = {}
{
  const lines = WORKFLOWS_GUIDE.split('\n')
  let zone: 'intro' | 'overview' | 'section' = 'intro'
  let curId = ''
  let cur: string[] = []
  let curTitle = ''
  const flush = () => {
    if (zone === 'section' && curId) SECTIONS[curId] = { title: curTitle, body: cur.join('\n').trimEnd() }
  }
  for (const line of lines) {
    const overviewHead = line === '### Workflow overview'
    const numbered = /^### \d+\./.exec(line)
    if (overviewHead || numbered) {
      flush()
      cur = []
      if (overviewHead) {
        zone = 'overview'
        continue
      }
      zone = 'section'
      curTitle = line.replace(/^### \d+\.\s*/, '')
      curId = /\(([a-z0-9-]+)\)\s*$/.exec(line)?.[1] ?? ''
      continue
    }
    if (zone === 'intro') GUIDE_INTRO.push(line)
    else if (zone === 'overview') {
      if (line.startsWith('- ')) {
        // The "prerequisite path" bullet has no id (same procedure as "outline"); it goes with outline
        const id = OVERVIEW_ORDER.find((k) => line.includes('`' + k + '`')) ?? (line.includes('Prerequisite path') ? 'outline' : '')
        if (id) (OVERVIEW_BY_ID[id] ??= []).push(line)
      }
    } else cur.push(line)
  }
  flush()
}

/**
 * Regroup the procedures by the selected built-in workflow plane (ids omitted / null = all).
 * Numbering is recomputed over the selected set (1..N); the intro and overview wording match the
 * original verbatim.
 */
export function workflowGuideFor(ids?: ReadonlySet<string> | null): string {
  const wanted = (id: string): boolean => !ids || ids.has(id)
  const parts: string[] = [GUIDE_INTRO.join('\n').trimEnd(), '', '### Workflow overview']
  for (const id of OVERVIEW_ORDER) if (wanted(id)) parts.push(...(OVERVIEW_BY_ID[id] ?? []))
  let n = 0
  for (const id of SECTION_ORDER) {
    if (!wanted(id)) continue
    const sec = SECTIONS[id]
    if (!sec) continue
    n++
    parts.push('', '### ' + n + '. ' + sec.title, sec.body)
  }
  return parts.join('\n')
}

/**
 * The compact-context procedure section (**unnumbered, standalone section**): appended at the end
 * of the common prefix shared by all four executing roles (compact is an all-member built-in
 * procedure; automatic compression isn't split by role, see agentSharedPrefix); it is no longer
 * rendered again in each role's dedicated workflow list (callers of workflowGuideFor pass the
 * plane with compact removed).
 */
export function compactWorkflowSection(): string {
  const sec = SECTIONS['compact']
  return '### [Compact] Long-session handoff summary (compact)\n' + (sec?.body ?? '')
}

/**
 * Full procedure text for one built-in workflow (title + body), reused by the file-content
 * generation description library.
 *
 * The description library must not hand-copy another "what a classroom should look like": what's
 * returned here is the same procedure the role / work sees on the first round, avoiding drift
 * between the schema and the real workflow discipline.
 */
export function workflowSectionFor(id: string): string {
  const sec = SECTIONS[id]
  return sec ? `### ${sec.title}\n${sec.body}` : ''
}

