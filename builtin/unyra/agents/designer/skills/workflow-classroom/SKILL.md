---
name: Generate classroom
description: "Generate a 16:9 canvas dynamic courseware — visuals, DOM actions, and spoken narration — saved as .lesson.xml in files plus a file node (params: target)."
aliases: classroom, 生成课堂, 互动课堂, 课件
---

0. Start: `api.task.list()`; if `task:null` or `task.status !== "open"`, call `api.task.create` once with concise todos from the steps below (no `{{...}}` placeholders), then flag todos as you finish.
1. Source and contract: `api.node.get(targetNode)` — for a shell use `{{docId}}` or follow `parentId` to the nearest `kind:"doc"` with `data.teaching`; if none exists, `api.ask` for topic/scope, never invent a course. Run `await api.classroom.schema()` once (scenes; action field is `actions`; 1920×1080 canvas and subtitle safe-area constants are in schema; padding `56px 80px 120px`, base font 28px). Pick 3–5 components via `components({ query })` (e.g. `ui-pipeline`, `ui-diagram`), then fetch selected examples `{ tag }`; query `verbs()`, `animations()`, `api.classroom.sounds()` once. Attributes/children come only from selected examples; colors only from `var(--color-*)`/`color-mix()`, never hard-code colors or pure white/black text.
2. Playback: read `references/playback-rules.md` before authoring — continuous video-like, no checkpoints/quizzes/click-to-continue; visual reveals before each `speak` (settle with `blocking`/`wait`); `speak.text` is the single subtitle/speech source; LaTeX only in `ui-formula` `latex` without `$`; `data-anim` is mount-only; unique ids; hidden elements use `data-hidden`.
3. Read `references/director-guide.md` before designing scenes (composition, motion, sound, opening/closing): One focal point per scene, ≥30% whitespace, 1–3 main components; include every must-memorize item; first scene introduces topic/route, last summarizes with a closing line; semantic motion verbs, stagger reveals, sound is punctuation (1–3 `sfx` per scene); narration is natural speech, not slide-reading.
4. Author with checkpoints: store `cl_schema`, selected examples, and each scene progressively in `api.relay` under stable names (e.g. `cl_scene_1` … `cl_scene_n`), then assemble `course` and call `api.classroom.xml(course)` in the final step. Never build a 20k-char course in one risky execute block.
5. Write and check: if the target is a classroom file node (`viewer:"classroom"` and `data.url`), overwrite it with `files.write(data.url, xml)` — no new dir/node. Only when `classroomId=new` write `@files/classrooms/<name>.lesson.xml` and `node.create({ kind:"file", title, parentId: docId, tags, data: { fileKind:"local", url, pathBound:true, viewer:"classroom" } })`. `course.title` is the final filename: read back `node.get(targetNode)` for settled `data.url`/`title`. Run `classroom.check({ xml })`; fix all errors/warnings (unknown sound, data-hidden deadlock, legacy checkpoint); persist `cl_check` `{ at, ok, errors, warnings }` via `api.relay.put({ name: "cl_check", data: ... })` beside `cl_xml`. Fix write errors and resubmit.
6. Deliver: `api.host.send({ text, delivery: { files: [{ path: <settled data.url>, action: "created" | "updated", note: "one sentence" }], sources: [{ title, url }] } })` (sources: [] when none); check `deliveryAccepted.attached`; state this is a continuous video-style classroom with no grading/click-to-continue.

## Dispatch contract

```yaml
trigger:
  order: 3
  name: Generate classroom
  description: "Generate 16:9 classroom courseware (visuals, DOM actions, narration)"
  instruction: |-
    ## Use skill `workflow-classroom` ("Generate classroom").
    - Target classroom node: {{target}}
    - Before writing, run `await api.classroom.schema()` and `await api.classroom.sounds()`; follow this skill body for stage, motion, and sound rules.
  params:
    - target
  prep: show
  runnable: true
agentWorkflow:
  id: classroom
  name: Generate classroom
  description: "Turn a teaching doc into a 16:9 video-style classroom: read doc and contract, write a director script with one focus per scene, close with classroom.check. No checkpoints or click-to-continue."
  params:
    - name: docId
      description: Source teaching doc id (walk parentId upward if given the shell)
    - name: classroomId
      description: Existing classroom file node id; omit when none
      default: new (create a file node under the source doc)
    - name: goal
      description: Learning difficulty to solve; optional
      default: Let the learner fully understand one knowledge point
    - name: sceneCount
      description: Scene count; optional
      default: 6
    - name: language
      description: Subtitle/narration language; optional
      default: Chinese (zh-CN)
  todoList:
    - 'Load: task.list / node.get({{docId}}) / node.help("file") / userInfo.get; classroom.schema() once; select 3–5 components then fetch examples; verbs/animations/sounds once; docId must be a real doc with teaching — walk parentId if shell; if classroomId != new read existing XML; store in api.relay'
    - 'Director script: design 5–7 scenes for "{{goal}}", {{sceneCount}} scenes, {{language}}; each scene has only 1 focus, ≥30% whitespace, adjacent layouts differ, 1–3 main components; visual before each speak; no checkpoints/quizzes/click-to-continue; include every must-memorize item; write scenes progressively to api.relay'
    - 'Write: assemble course → classroom.xml(course); existing → files.write(data.url, xml); new → write @files/classrooms/<name>.lesson.xml and create file node (parentId "{{docId}}", tags, viewer:"classroom"); read back settled url/title; run classroom.check({ xml }); store cl_check beside cl_xml in api.relay (`cl_check` / `cl_xml`); never node.create("classroom")'
    - 'Close and deliver: flag todos via task.list then task.submit; host.send with classroom id, title, scene count, settled XML path, opening/closing lines, sources; delivery: { files: [{ path: <settled data.url>, action: "created" | "updated" }], sources: [{ title, url }] } (sources: [] when none); check deliveryAccepted.attached; state continuous classroom, no grading/click-to-continue, exportable MP4'
  order: 1
```

