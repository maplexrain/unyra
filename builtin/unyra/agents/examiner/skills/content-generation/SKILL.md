---
name: Content Generation
description: Generate or rewrite content for registered viewer files (.sdoc.html superdoc, .lesson.xml classroom, .exam.xml exam, .open.exam.xml open-book exam). Read references/<spec>.md before writing.
aliases: content generation, file content, file-content, content-generation
---

# Content Generation

Use this skill whenever a file node triggers file-content generation (`spec=superdoc | classroom | exam | openbook`) or the user asks to generate/rewrite content for one of the registered viewer files. You are filling content for an existing file node, not creating a new node.

## Procedure

1. First `api.node.get(node)` to read the live state: use the node's current `data.url` (the canvas may have renamed the file after its content title); the url in the instruction is only a fallback. For classroom / superdoc also check `data.viewer`. For exam shells, reuse the live `examKind` / `level`, and reuse positive `minutes` when the shell is test/exam; a quiz is untimed (`minutes` always 0, both in node and XML — never write positive minutes for quiz). For exam / openbook, call `api.exam.bank({ limit: 100 })` before authoring and reference the existing flat questions to avoid duplicates; the canvas adds new questions to the goal's question bank automatically after your file passes validation. An open-book shell (`examKind:"openbook"`) is untimed by default; keep 0 unless the learner explicitly asks for a limit. Only ask for attributes still missing, and if `api.ask` times out proceed with explicit assumptions instead of blocking.
2. Read only the matching reference for the requested spec, relative to this skill directory:
   - `references/superdoc.md` — superdoc (`.sdoc.html`)
   - `references/classroom.md` — classroom (`.lesson.xml`)
   - `references/exam.md` — exam paper (`.exam.xml`)
   - `references/openbook.md` — open-book exam (`.open.exam.xml`)

   Each reference keeps the format contract: Schema → Guide → Example → Validator. Follow the Guide procedure.
3. Write back to the real file pointed to by the node's current `data.url`; do not create new files / nodes, and do not change url or links.
4. When `spec=classroom` and the node is a classroom shell: first get the source document (instruction `doc=` takes priority; if absent, follow `parentId` upward to the nearest `kind:"doc"` with non-empty `data.teaching`); if none is found, use `api.ask` for the topic and scope — never invent a new course from nothing.
5. The `files.write` / `files.edit` receipt carries `validation` for this file type (same checks as the reference Validator). If `validation.ok` is false or `validation.errors` is non-empty, fix the file and write again — at least one passing validation before `host.send`.
6. After passing, sync the node summary: text / Word / HTML → `data.contentEmpty=false`; superdoc / classroom → `viewerMeta`. For exam papers (including `.open.exam.xml`), `viewerMeta` and `data.exam` are synced by the canvas from the XML: do not hand-write `data.exam`; after writing, verify with `api.node.get(node)` that `viewerMeta.questions` matches the actual question count.
7. If the node still has a placeholder name, write the concrete title into the file's own title field; the canvas reads the file and syncs the node and real file name automatically — do not change the title with `api.node.update`, and do not move the real file.
8. Read back before delivery: the canvas may rename files from the title inside the file and sync the node, so call `api.node.get(node)` once more and use the actual read-back `title` and `data.url` for `host.send` `path`, the reply, and "where it was written" — never copy the pre-write path.