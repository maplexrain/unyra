---
name: Import study materials
description: "Import a material source the user explicitly provides (local folder/file path or file list) verbatim into the goal's files area and build a library topology: root doc, directory subdocs, one reference node per file. Not for ordinary reading/Q&A."
aliases: import-materials
---

# Import study materials

1. Single load and source check: concurrently call task.list / node.list / node.help("doc") / node.help("file") / userInfo.get, await all. Split {{source}} by newline into a path list (semicolon also accepted), files.stat each to determine file or directory; allow only "one directory" or "one/multiple files", not a mixed list. For a directory, recurse the whole tree with files.list + files.stat and record relative paths, is-directory, byte sizes, top-level groups, and total file count into api.relay; for a file list record each file's absolute path, file name, and byte size. Record directory structure only; do not read file contents or stuff them into context. If the source is unreadable, send ask once for the correct path — do not guess.
2. Copy verbatim into the goal files area: use `@files/imports/<safe-short-name>-<8-random-chars>` as the target root (strip spaces and illegal chars from title, ensure the directory does not exist; change suffix if it does). For a directory source use one files.copy(source, targetRoot, { overwrite: false }) recursive copy (do not pre-create target root, to avoid an extra nested directory); for file sources first files.mkdir targetRoot, then copy each file to `targetRoot/<original file name>`, using `targetRoot/<index>-<original file name>` on name conflicts. After copying, files.stat each to confirm top-level existence, and write the mapping "source relative path → @files/imports/... reference" into api.relay. Binary files, PDFs, and images also use files.copy — never read text one by one and write back.
3. Build root document and directory subdocuments: node.create doc for the "{{title}}" root document (data.description 150–300 chars describing source, directory count, file count, and usage; data.teaching writes a one-page library overview including directory tree and "which file to start with" advice); then create one doc subdocument per top-level directory (parentId=root doc id, title=directory name, data.description describes the directory, data.teaching lists its files and reading order); if the root directory directly contains files or the source is a multi-file list, add a "Root files" subdocument; when keepStructure=no create only one "Library files" subdocument. Every chapter is a doc subdocument attached directly to the root document or parent directory; the id/kind in the create receipt is the assertion — do not re-read after creating.
4. Build directory documents and file reference nodes: follow the directory structure in api.relay, reusing already-created top-level directory subdocs directly; for nested subdirectories create doc again (title=directory name, parentId=nearest parent directory doc id, data.description describes the directory, data.teaching lists its files and reading order). Merge images before creating nodes: for consecutive images / scanned pages of the same article (e.g. page-01, page-02 with the same prefix, or scattered images of the same handout in one directory), first use `api.files.imagesToPdf({ images: ordered path array, output: "@files/imports/.../<article name>.pdf", title })` to make one article-level PDF, then create one file node only for that PDF; even a single standalone image is merged into a single-page PDF, no pure image nodes; keep original images in the copied files directory, never create one file node per image; if a directory contains multiple articles, make one PDF per article. Then create file nodes for non-image files one by one (title=file name, parentId=owning directory doc id, data.fileKind="local", data.url=`@files/imports/.../<relative path>`). keepStructure={{keepStructure}}; if no, attach all file nodes directly under the "Library files" subdocument. File nodes reference only the copied path, never the original source path. Last, manage them with a summary node: under each directory doc create one `group` node (`node.create({ kind: "group", title: "<directory> · References", parentId: <directory doc id>, data: { memberIds: [] } })`) and collect every file node of that directory with `node.groupAdd(groupId, fileNodeId)`; reuse an already-created summary node instead of adding a second one, and never re-parent a file node into the group (a group is a sibling of its members, not their parent).
5. Reconcile and close: read all nodes with one node.list, count directory subdocuments under the root (including nested) and file nodes; total file nodes must equal the "logical material count" in api.relay (image groups count as one PDF, not per original image); then spot-check 3–5 file nodes' data.url with files.stat to confirm readability. For missing files create only the missing ones, do not rebuild the whole tree; do not hand-write canvas coordinates, the topology lays out automatically. Confirm all todos are flagged via task.list then task.submit, then use host.send to deliver root doc id, directory subdoc ids, copied files location, directory count, logical material count, and source path; include delivery: { files: [{ path: "@docs/<root doc uuid>", action: "created" }, ...directory subdocs as @docs/<uuid>, ...file nodes as their actual @files/... paths], sources: [] } and check receipt deliveryAccepted.attached; clearly state materials were "copied" not moved, and the original directory is unchanged.

## Dispatch contract

```yaml
agentWorkflow:
  id: import-materials
  name: Import study materials
  description: "Use only when the user explicitly provides a material source
    (local folder path, file path, or multi-line file list) and asks to \"import
    materials / build a library / put materials into the topology\"; do not
    trigger for ordinary reading, summarizing, Q&A, or just opening one file.
    Approach: copy sources verbatim into the current goal's files area
    (`@files/imports/...`), then build a \"library\" root doc + directory
    subdocs + one reference node per file according to the directory structure."
  params:
    - name: source
      description: "Material source: absolute path of a local folder, or absolute
        path(s) of one/multiple files (separate multiple with newlines)"
    - name: title
      description: Library name; optional
      default: Study library
    - name: language
      description: Language for document and node titles; optional
      defaultFrom: profile.language
    - name: keepStructure
      description: "Whether to keep source directory hierarchy: yes groups by
        directory; no flattens everything under one library document; optional"
      default: yes
  todoList:
    - "Single load and source check: concurrently call task.list / node.list /
      node.help(\"doc\") / node.help(\"file\") / userInfo.get, await all. Split
      {{source}} by newline into a path list (semicolon also accepted),
      files.stat each to determine file or directory; allow only \"one
      directory\" or \"one/multiple files\", not a mixed list. For a directory,
      recurse the whole tree with files.list + files.stat and record relative
      paths, is-directory, byte sizes, top-level groups, and total file count
      into api.relay; for a file list record each file's absolute path, file name,
      and byte size. Record directory structure only; do not read file contents
      or stuff them into context. If the source is unreadable, send ask once for
      the correct path — do not guess."
    - 'Copy verbatim into the goal files area: use
      `@files/imports/<safe-short-name>-<8-random-chars>` as the target root
      (strip spaces and illegal chars from title, ensure the directory does not
      exist; change suffix if it does). For a directory source use one
      files.copy(source, targetRoot, { overwrite: false }) recursive copy (do
      not pre-create target root, to avoid an extra nested directory); for file
      sources first files.mkdir targetRoot, then copy each file to
      `targetRoot/<original file name>`, using `targetRoot/<index>-<original
      file name>` on name conflicts. After copying, files.stat each to confirm
      top-level existence, and write the mapping "source relative path →
      @files/imports/... reference" into api.relay. Binary files, PDFs, and images
      also use files.copy — never read text one by one and write back.'
    - 'Build root document and directory subdocuments: node.create doc for the
      "{{title}}" root document (data.description 150–300 chars describing
      source, directory count, file count, and usage; data.teaching writes a
      one-page library overview including directory tree and "which file to
      start with" advice); then create one doc subdocument per top-level
      directory (parentId=root doc id, title=directory name, data.description
      describes the directory, data.teaching lists its files and reading order);
      if the root directory directly contains files or the source is a
      multi-file list, add a "Root files" subdocument; when keepStructure=no
      create only one "Library files" subdocument. Every chapter is a doc
      subdocument attached directly to the root document or parent directory;
      the id/kind in the create receipt is the assertion — do not re-read after
      creating.'
    - 'Build directory documents and file reference nodes: follow the directory
      structure in api.relay, reusing already-created top-level directory subdocs
      directly; for nested subdirectories create doc again (title=directory
      name, parentId=nearest parent directory doc id, data.description describes
      the directory, data.teaching lists its files and reading order). Merge
      images before creating nodes: for consecutive images / scanned pages of
      the same article (e.g. page-01, page-02 with the same prefix, or scattered
      images of the same handout in one directory), first use
      `api.files.imagesToPdf({ images: ordered path array, output:
      "@files/imports/.../<article name>.pdf", title })` to make one
      article-level PDF, then create one file node only for that PDF; even a
      single standalone image is merged into a single-page PDF, no pure image
      nodes; keep original images in the copied files directory, never create
      one file node per image; if a directory contains multiple articles, make
      one PDF per article. Then create file nodes for non-image files one by one
      (title=file name, parentId=owning directory doc id, data.fileKind="local",
      data.url=`@files/imports/.../<relative path>`).
      keepStructure={{keepStructure}}; if no, attach all file nodes directly
      under the "Library files" subdocument. File nodes reference only the
      copied path, never the original source path. Then create one summary
      (`group`) node per directory doc and collect that directory''s file nodes
      with node.groupAdd; reuse an existing summary node, never re-parent a
      file node into the group.'
    - "Reconcile and close: read all nodes with one node.list, count directory
      subdocuments under the root (including nested) and file nodes; total file
      nodes must equal the \"logical material count\" in api.relay (image groups
      count as one PDF, not per original image); then spot-check 3–5 file nodes'
      data.url with files.stat to confirm readability. For missing files create
      only the missing ones, do not rebuild the whole tree; do not hand-write
      canvas coordinates, the topology lays out automatically. Confirm all todos
      are flagged via task.list then task.submit, then use host.send to deliver
      root doc id, directory subdoc ids, copied files location, directory count,
      logical material count, and source path; include delivery: { files: [{
      path: \"@docs/<root doc uuid>\", action: \"created\" }, ...directory
      subdocs as @docs/<uuid>, ...file nodes as their actual @files/... paths],
      sources: [] } and check receipt deliveryAccepted.attached; clearly state
      materials were \"copied\" not moved, and the original directory is
      unchanged."
  order: 3
```

