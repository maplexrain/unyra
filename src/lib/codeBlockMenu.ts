/**
 * Floating menu on the right of code blocks: **copy** (pseudo-compile and run retired with that
 * feature; only copy remains here).
 *
 * Why imperative DOM rather than a React component: it mounts into the very DOM produced by
 * renderNote (same layer as images, annotations, static files; see hydrateDocumentFences in
 * lib/documentFences). That DOM is owned exclusively by MarkdownView and React does not touch it;
 * dropping a React root in would only make both sides fight over the same nodes.
 */
import { t } from '../i18n'
import { popScale, spawnInkRipple } from './motion'

/** Mount state for one code block: references to the source and a few labels */
interface Block {
  /** Raw code text (textContent stays the original after highlighting) */
  text: string
  label: HTMLElement
  disposed: boolean
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function flash(label: HTMLElement, text: string): void {
  const old = label.textContent ?? ''
  label.textContent = text
  window.setTimeout(() => {
    // If something else edited the title during this brief moment, do not grab it back.
    if (label.textContent === text) label.textContent = old
  }, 1200)
}

async function doCopy(b: Block): Promise<void> {
  try {
    await navigator.clipboard.writeText(b.text)
    flash(b.label, t('Copied'))
    popScale(b.label)
  } catch {
    flash(b.label, t('Copy failed'))
  }
}

function mount(pre: HTMLElement, code: HTMLElement): Block {
  const wrap = el('div', 'moji-run-block')
  const menu = el('div', 'moji-run-menu')
  menu.setAttribute('role', 'toolbar')
  menu.setAttribute('aria-label', t('Code block actions'))
  const btn = el('button', 'moji-run-btn moji-press')
  btn.type = 'button'
  btn.dataset.act = 'copy'
  const label = el('span', 'moji-run-label', t('Copy'))
  btn.append(label)
  menu.append(btn)

  const block: Block = { text: code.textContent ?? '', label, disposed: false }
  btn.addEventListener('click', (e) => { spawnInkRipple(e); void doCopy(block) })

  pre.dataset.mojiRun = 'done'
  const parent = pre.parentElement
  if (parent) parent.insertBefore(wrap, pre)
  wrap.append(pre, menu)
  return block
}

/**
 * Mount the copy menu for every code block in the root; returns a cleanup function (same contract
 * as the other hydrate functions).
 */
export function hydrateCodeRun(root: HTMLElement): () => void {
  const blocks: Block[] = []
  for (const pre of Array.from(root.querySelectorAll<HTMLElement>('pre'))) {
    if (pre.dataset.mojiRun) continue
    const code = pre.querySelector('code')
    if (!code) continue
    try {
      blocks.push(mount(pre, code as HTMLElement))
    } catch (err) {
      console.warn('[coderun] Code block menu could not be attached', err)
    }
  }
  return () => {
    for (const b of blocks) b.disposed = true
  }
}
