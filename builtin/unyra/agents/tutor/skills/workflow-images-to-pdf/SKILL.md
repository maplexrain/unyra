---
name: Images to PDF
description: Combine scattered page images or scans of one article into one
  article-level PDF and create only one PDF file node (never one node per
  image).
aliases: images-to-pdf, images pdf, 图片转PDF, 合并图片
---

# Images to PDF

Triggered when study material consists of scattered page images, scans, or screenshots of the same article, or when the user explicitly asks to combine loose images into one readable document.

1. Split the image list (newline / semicolon separated) and check each image with `api.files.stat`; group images by article (consecutive pages with the same prefix or the same handout in one directory).
2. Combine in reading order with `api.files.imagesToPdf({ images, output: '@files/<safe title>.pdf', title })`. Only PNG/JPEG are supported; convert WebP/GIF first.
3. Create only one file node for the combined PDF (`kind: 'file'`, `viewer` inferred from `.pdf`, `parentId` only when a real parent node is supplied). Never create one file node per original image; original images stay as source files only.
4. Verify PDF size and page count, then deliver the PDF node and a short note.

## Dispatch contract

```yaml
trigger:
  order: 11
  name: Images to PDF
  description: Combine scattered page images / scans of one article into one
    article-level PDF and create only one PDF file node (never one node per
    image)
  instruction: >-
    ## Use skill `workflow-images-to-pdf` ("Images to PDF").

    - Image paths (in page order): {{images}}

    - Combine only one article-level PDF and create only one PDF file node; do
    not create a file node per image.

    - Arrange images of the same article in reading order; if unsure whether
    they belong to one article, ask the user once first.

    - Dispatch to a work with `api.work.send({ id, text: "Use skill
    workflow-images-to-pdf. images={{images}}" })`; fill `title` / `parentId` from
    the current context.
  params:
    - images
  runnable: false
agentWorkflow:
  id: images-to-pdf
  name: Images to PDF
  description: "Use only when the study material provided by the user consists of
    scattered page images / scans / screenshots of the same article, or the user
    explicitly asks to organize loose images into one readable document.
    Approach: combine images in reading order into one article-level PDF, then
    create only one PDF file node — never one node per image. Do not trigger for
    a single image, an unrelated image collection, or when the user just wants
    to view one image."
  params:
    - name: images
      description: "List of image paths for the same article: absolute paths or @files
        paths, separate multiple with newlines; array order is PDF page order"
    - name: title
      description: Article title, used as PDF title and file node title; optional
      default: Image material
    - name: parentId
      description: Parent node uuid for the PDF file node; optional — omit to create a
        standalone file node
      default: (standalone file node)
    - name: language
      description: Language for file node title and delivery notes; optional
      default: Chinese (zh-CN)
  todoList:
    - "Load and group: first task.list / node.help(\"file\") / userInfo.get;
      split {{images}} by newline, files.stat each to confirm it is an image
      file, files.list directories first. Group by article: consecutive pages
      with the same prefix, or the same handout in one directory, form one
      group; one PDF per group. If the user's images clearly belong to multiple
      articles, split into multiple PDFs; if unclear, send ask once — do not
      force them together. Write the ordered image list and output path into
      api.relay."
    - "Combine into PDF: use `api.files.imagesToPdf({ images: ordered path
      array, output: \"@files/<safe title>.pdf\", title: \"{{title}}\" })`; page
      order strictly follows api.relay, do not reorder by directory traversal.
      Only PNG/JPEG supported; convert WebP/GIF formats first. After combining,
      files.stat to confirm PDF size > 0 and pageCount equals image count; do
      not stuff each image's base64 or body into context."
    - 'Create only one file node: `api.node.create({ kind: "file", title:
      "{{title}}.pdf", tags: ["material","PDF"], data: { fileKind: "local", url:
      "@files/<safe title>.pdf" } })`, include parentId only when a real parent
      node uuid is available. Never create one file node per original image; let
      the PDF file node stand alone if no suitable parent. If a same-named node
      exists, use node.search to reuse/update — do not create duplicates.'
    - 'Close and deliver: node.list spot-check that only a PDF file node was
      added this round, no image nodes; confirm all todos are flagged via
      task.list then task.submit, then use host.send to deliver PDF path, page
      count, file node id, and a note that "original images are source files
      only and not in the topology"; include delivery: { files: [{ path: <actual
      PDF file path>, action: "created" }], sources: [] } and check receipt
      deliveryAccepted.attached. If the user previously created image nodes,
      only mention they can be cleaned up — do not delete on your own.'
  order: 4
```

