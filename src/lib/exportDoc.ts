/**
 * Document export: turn one Markdown into a portable file (.md / .html / .pdf).
 *
 * This layer only owns 'what the product looks like', not 'where it's saved' —
 * persistence and native dialogs are in the main process (see file:saveText and
 * file:exportPdf in electron/main.ts); what's produced here is plain strings.
 *
 * The three formats share one body but take different paths:
 * - md: the source goes **verbatim**, not a character processed. This is the real
 *   copy for Git or re-import;
 * - html / pdf: the body is rendered by renderNote (same parsing as preview), then
 *   the things only possible at render time are added — annotations, resource
 *   images, plots, moji: internal links.
 *
 * Two choices run through the whole file:
 *
 * 1. **Formulas use MathML, not KaTeX's HTML**. KaTeX's layout relies on its own twenty
 *    woff2 files; to make an HTML show formulas correctly off-app, the fonts would
 *    have to be base64-carried into the file (~2MB). KaTeX also emits MathML by
 *    default (.katex-mathml), which browsers natively lay out — so in the export the
 *    .katex-html is hidden and .katex-mathml shown: zero font dependency, size
 *    unchanged (see export.css).
 *
 * 2. **Plots carry the image already drawn in preview**. The drawing library doesn't
 *    go into the export (it's 800+ KB itself), so only the SVG snapshot already drawn
 *    in the preview DOM is copied over (see plotSnapshots). If the count doesn't
 *    match, don't paste the batch at all — better one fewer image than pasting an
 *    image under the wrong section.
 */

import type { Annotation } from '../learn/types'
import { STATIC_SCHEME, uuidFromHref } from '../learn/static'
import { t } from '../i18n'
import { applyAnnotation } from './annotation'
import { highlightCodeIn } from './codeHighlight'
import { DOC_TW_CLASS, docTailwindCss } from './docTailwind'
import { renderNote, ensureKatexMathMl } from './markdown'
import { escapeHtml } from './htmlEscape'
import EXPORT_CSS from './export.css?raw'

export type ExportFormat = 'md' | 'html' | 'pdf'

/** Export palette: when preview is dark, the exported web page/PDF follows dark too */
export type ExportTheme = 'light' | 'dark'

/** PDF paper */
export type ExportPageSize = 'A4' | 'A3' | 'Letter'

export interface ExportFormatInfo {
  id: ExportFormat
  label: string
  /** One-line description (the line under the option card) */
  hint: string
  ext: string
}

export const EXPORT_FORMATS: ExportFormatInfo[] = [
  {
    id: 'md',
    label: 'Markdown 源文件',
    ext: 'md',
    hint: '原样导出这份文档的源文：公式与图片引用都保持原样，适合再导入回来、或放进 Git 存档。',
  },
  {
    id: 'html',
    label: 'HTML 网页',
    ext: 'html',
    hint: '单文件网页：排版、公式、图片全部内嵌在里面，双击就能用浏览器打开，也能直接发给别人。',
  },
  {
    id: 'pdf',
    label: 'PDF 文档',
    ext: 'pdf',
    hint: '按纸张分页排好，适合打印或存档；公式用浏览器原生的 MathML 排，不依赖字体文件。',
  },
]

export const formatInfo = (id: ExportFormat): ExportFormatInfo =>
  EXPORT_FORMATS.find((f) => f.id === id) ?? EXPORT_FORMATS[0]

/* ---------- Filename ---------- */

/**
 * Characters forbidden in filenames on Windows; control chars are replaced with
 * spaces too.
 *
 * The control-char class is deliberate: titles come from study data and may contain
 * line breaks, tabs, or even a pasted \u0000, so the no-control-regex guard is
 * disabled.
 */
// eslint-disable-next-line no-control-regex
const BAD_NAME = /[\\/:*?"<>|\u0000-\u001f]/g

/**
 * Windows reserved device names: CON.md can't be opened **with a suffix either**, and
 * the odds a doc title happens to be 'CON' aren't zero (they exist in foreign
 * material), so guard against it.
 */
const RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** Doc title → filename-safe part (extension excluded). Empty titles, odd chars, and over-length are cleaned here */
export function fileBaseName(title: string): string {
  const cleaned = title
    .replace(BAD_NAME, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // Trailing dots and spaces are silently dropped on Windows; strip them ourselves first, so the suggested filename matches what's actually saved
    .replace(/[. ]+$/, '')
  // 64 characters: a Chinese title character counts three bytes, longer and it approaches the path length limit
  const name = (cleaned || t('未命名文档')).slice(0, 64).trim()
  return RESERVED_NAME.test(name) ? t('文档-{0}', name) : name
}

export const exportFileName = (title: string, format: ExportFormat): string =>
  fileBaseName(title) + '.' + formatInfo(format).ext

/* ---------- Assemble one complete HTML ---------- */

export { escapeHtml }

export interface HtmlDocInput {
  title: string
  /** The meta line under the header title (node path, doc kind, word count, …) */
  meta: string[]
  /** Body HTML (see exportBody) */
  body: string
  /**
   * Styles for the Tailwind utility classes in the body (see exportBody's css and
   * lib/docTailwind). The preview copy is injected into <head> at runtime and can't
   * be carried into the file; without it the whole block is absent.
   */
  docCss?: string
  theme: ExportTheme
  /** Footer right-side signature (export time) */
  stamp: string
}

/**
 * Assemble the body into a **self-contained** HTML: styles inlined, images as data
 * URLs, formulas as MathML; the whole file references no external resource —
 * offline, another machine, or sent directly to someone, it looks the same.
 *
 * Built with an array rather than a template string: the body can be long (hundreds
 * of thousands of chars), so fewer joins is better; and every segment here is a
 * fixed literal, so the array shows the product structure at a glance.
 */
export function standaloneHtml(input: HtmlDocInput): string {
  const out: string[] = [
    '<!doctype html>',
    '<html lang="zh-CN" data-theme="' + (input.theme === 'dark' ? 'dark' : 'light') + '">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="generator" content="归一 Unyra">',
    '<title>' + escapeHtml(input.title) + '</title>',
    '<style>',
    EXPORT_CSS.trim(),
    '</style>',
  ]
  // The document's Tailwind copy is its own block: it's computed per this doc's class names, and mixing it into EXPORT_CSS would imply
  // those classes belong in that static style. Its selectors all carry the .moji-doc-tw prefix (see lib/docTailwind),
  // and the class on <main> below is its scope.
  if (input.docCss) out.push('<style>', input.docCss, '</style>')
  out.push(
    '</head>',
    '<body>',
    '<div class="page">',
    '<header class="export-head">',
    '<div class="export-kicker">' + t('归一 UNYRA · 学习文档') + '</div>',
    '<h1 class="export-title">' + escapeHtml(input.title) + '</h1>',
  )
  if (input.meta.length) {
    out.push('<div class="export-meta">' + input.meta.map((m) => '<span>' + escapeHtml(m) + '</span>').join('') + '</div>')
  }
  out.push('</header>')
  out.push('<main class="note-preview ' + DOC_TW_CLASS + '">')
  out.push(input.body)
  out.push('</main>')
  out.push('<footer class="export-foot">')
  out.push('<span>' + t('由 归一 Unyra 导出') + '</span>')
  out.push('<span>' + escapeHtml(input.stamp) + '</span>')
  out.push('</footer>')
  out.push('</div>')
  out.push('</body>')
  out.push('</html>')
  out.push('')
  return out.join('\n')
}

/* ---------- Plots ---------- */

/**
 * The drawn image in preview → outer HTML portable into the export.
 *
 * Three fixes:
 * - Placeholder 'drawing plot…': the image is already drawn; this line shouldn't
 *   follow;
 * - Formula label HTML overlay (.moji-plot-label): its left/top were computed for the
 *   width at the time; on a different page width they'll misalign, so remove the
 *   whole batch and restore the SVG original text it hid;
 * - data-plot (raw JSON): nobody redraws it in the export; keeping it just bloats the
 *   file.
 */
export function plotSnapshot(live: Element): string {
  const box = live.cloneNode(true) as HTMLElement
  box.querySelector('.moji-plot-hint')?.remove()
  for (const n of Array.from(box.querySelectorAll('.moji-plot-label'))) n.remove()
  for (const t of Array.from(box.querySelectorAll('text'))) {
    if ((t as SVGTextElement).style.display === 'none') (t as SVGTextElement).style.removeProperty('display')
  }
  box.removeAttribute('data-plot')
  return box.outerHTML
}

/**
 * Snapshots of all plots in the body root, **in appearance order** (matching the
 * order in exportBody; aligned by this). Not-yet-drawn ones (placeholder or failed
 * to draw) get an empty string; exportBody skips that one on an empty string.
 */
export function plotSnapshots(root: HTMLElement | null): string[] {
  if (!root) return []
  return Array.from(root.querySelectorAll('.moji-plot')).map((el) =>
    el.querySelector('svg') ? plotSnapshot(el) : '',
  )
}

/* ---------- Body ---------- */

/** What one resource reference resolves to: display name + (images only) data URL */
export interface ExportAsset {
  name: string
  url: string | null
}

export interface BodyInput {
  source: string
  /** User annotations: kept in the export (dashed line + title); they are part of this document */
  annotations?: Annotation[]
  /** Resolve moji:static references. Absent input is treated as 'resource missing' throughout */
  resolveAsset?: (uuid: string) => Promise<ExportAsset | null>
  /** See plotSnapshots */
  plots?: string[]
  /** When off, images aren't inlined; only a note stays in place (the export is much smaller) */
  embedImages?: boolean
}

/**
 * Source → body HTML. Async for one reason only: inlining images reads from disk.
 *
 * No sanitization here: renderNote's product has already passed DOMPurify; afterward
 * we only 'change attributes to our own values' (src / title / class), nowhere
 * joining external text into HTML.
 */
/** Product of one body export: the HTML itself, and the Tailwind styles it uses (see BodyInput's note) */
export interface ExportBody {
  html: string
  /** Styles computed for the Tailwind utility classes this body uses; empty string when the body has no class names */
  css: string
}

export async function exportBody(input: BodyInput): Promise<ExportBody> {
  const root = document.createElement('div')
  root.innerHTML = renderNote(input.source)
  // In-app only KaTeX HTML is produced; export CSS lays out formulas via MathML, so add that copy back before leaving the app
  ensureKatexMathMl(root)

  /* ❶ Code block highlight: the preview copy's colors are added after DOM commit; the
   * export must add its own once. **Must wait for it to finish** before going on —
   * serialization happens at function end. Both syntax and result are cached, so a
   * code block just seen in preview costs almost no time here. */
  await highlightCodeIn(root)

  /* ① Annotations: same scheme as preview (see lib/annotation), except there's no overlay in the export; the content hangs on title instead */
  for (const a of input.annotations ?? []) applyAnnotation(root, a, input.source)
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('.moji-anno'))) {
    const body = el.dataset.anno
    if (body) el.title = body
    // data-anno* are internal hooks (the hover overlay finds content through them); unused in the export, clear them
    delete el.dataset.anno
    delete el.dataset.annoTerm
    delete el.dataset.annoKind
    delete el.dataset.annoId
    delete el.dataset.annoOccurrence
  }

  /* ② Plots: paste the drawn image back at the same position */
  const slots = Array.from(root.querySelectorAll('.moji-plot'))
  const snaps = input.plots ?? []
  if (snaps.length === slots.length) {
    for (let i = 0; i < snaps.length; i++) if (snaps[i]) slots[i].outerHTML = snaps[i]
  }

  const assetOf = async (uuid: string | null): Promise<ExportAsset | null> => {
    if (!uuid || !input.resolveAsset) return null
    try {
      return await input.resolveAsset(uuid)
    } catch {
      // A disk-read failure mustn't sink the whole export: that entry degrades to an 'not inlined' note
      return null
    }
  }

  const embedImage = async (img: HTMLImageElement): Promise<void> => {
    const hit = await assetOf(uuidFromHref(img.getAttribute('src') ?? ''))
    if (hit?.url && input.embedImages !== false) {
      img.setAttribute('src', hit.url)
      return
    }
    // Can't inline (switch off, resource missing, disk read failed): swap to a note instead of leaving a broken icon
    const alt = (img.getAttribute('alt') ?? '').trim()
    const note = document.createElement('span')
    note.className = 'moji-export-note'
    note.textContent = hit ? t('［图片 {0} 未内嵌］', hit.name) : alt ? t('［图片不在：{0}］', alt) : t('［图片不在］')
    img.replaceWith(note)
  }

  const markLink = async (a: HTMLAnchorElement): Promise<void> => {
    const hit = await assetOf(uuidFromHref(a.getAttribute('href') ?? ''))
    a.removeAttribute('href')
    a.classList.add('moji-x-link')
    // The link's own text is the author's note, kept as-is; only append 'which file this is' after it
    const note = document.createElement('span')
    note.className = 'moji-export-note'
    note.textContent = hit ? hit.name : t('资源不存在')
    a.appendChild(note)
  }

  /* ③ Resource references. Images and links handled concurrently: a doc citing a dozen images is common */
  await Promise.all([
    ...Array.from(root.querySelectorAll<HTMLImageElement>('img[src^="' + STATIC_SCHEME + '"]')).map(embedImage),
    ...Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href^="' + STATIC_SCHEME + '"]')).map(markLink),
  ])

  /* ④ Internal links (unyra:nodes / unyra:learn / unyra:super / legacy moji: protocols): they point at
   * things in the app and can't be opened in the export. Remove the href, keep the text
   * — keeping the color would be misleading. Resource links were already handled in ③ */
  for (const a of Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href^="unyra:"], a[href^="moji:"]'))) {
    a.removeAttribute('href')
    a.classList.add('moji-x-link')
  }

  /* ⑤ Document Tailwind: the body's utility classes need styles in the export too. Computed last —
   * earlier steps (images, links, plot snapshots) rewrite the DOM; collecting class
   * names from the rewritten result avoids missing any. */
  const css = await docTailwindCss(root)
  return { html: root.innerHTML, css }
}
