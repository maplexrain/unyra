/**
 * **Selection-menu controller for the content render layer**: any file browser page that wires it
 * up gets the full interaction: 'select text → popup menu → mark' and 'hover a mark → read / write
 * gloss / follow up'.
 *
 * This layer knows only two things, neither bound to a concrete file kind:
 * - `SurfaceSelection` (selection data, see lib/contentSurface): produced by a per-page `read`
 *   adapter (docs use `docSelection`; PDF / web pages can supply their own readers later);
 * - Annotation store adapter (`SurfaceAnnotationStore`): doc pages write a node, external files write
 *   a node or local storage, PDF writes an in-page rect — storage is the adapter's business, the menu
 *   actions have this single implementation.
 *
 * Since 2026-12 the selection menu has only 'mark': glosses (merged form of understand / note) hang
 * on marks and are managed centrally by the hover card (list / add / edit / delete / switch primary
 * gloss / follow-up); one mark may carry zero to many glosses.
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import type { Annotation, AnnotationAnchor, AnnotationStyle, Gloss } from '../../../learn/types'
import type { SurfaceSelection } from '../../../lib/contentSurface'
import { docSelection } from '../../../lib/contentSurface'
import {
  canAnnotate,
  refreshAnnotationPopup,
  showAnnotationPopup,
  type AnnotationActions,
} from '../../../lib/annotation'
import {
  annotationAnchorKey,
  annotationAnchorOf,
  annotationDomKey,
  createGloss,
  findAnnotationById,
  glossesOf,
  guessGlossKind,
  withGlobalMark,
  withGloss,
  withPrimaryGloss,
  withFirstGloss,
  withoutGlobalMark,
  withoutGloss,
} from '../../../learn/annotationModel'
import { generateUnderstandGloss, type UnderstandTabContext } from '../../../learn/ai/understand'
import { usePresence } from '../../../lib/presence'
import { t } from '../../../i18n'
import { SelectionMenuPopup, type MenuAction } from '../note/selectionMenu'
import UnderstandChatPanel from '../understand/UnderstandChatPanel'
import type { GlossOpenMode } from '../../../lib/annotation'
import { setGlossOpener } from '../note/glossOpener'
import { planSelectionAction } from '../selection/selectionActions'
import { useSelectionMenuHotkeys } from '../selection/useSelectionMenuHotkeys'

/** How annotations are persisted: decided by the page-supplied adapter (node store / local storage / PDF rect) */
export interface SurfaceAnnotationSave {
  term: string
  body: string
  style?: AnnotationStyle
  occurrence?: number
  anchor: AnnotationAnchor
  existingId?: string
  /** Optional caller-picked id for newly created annotations (guest surfaces open their panel before the prop round-trip) */
  id?: string
}

export interface SurfaceAnnotationStore {
  /** Current annotations for this content (shared by render and hit detection) */
  annotations: Annotation[]
  save: (input: SurfaceAnnotationSave) => void
  remove: (id: string) => void
  /** Whole-record replacement: gloss add/remove/edit, set primary gloss, toggle global mark all go through here (id unchanged) */
  update: (annotation: Annotation) => void
  /**
   * Read-only entries: global marks opened from another document laid onto this body; they belong to
   * the source node. They can only be viewed here — edits would not land on the source, so the panel
   * hides the edit entry.
   */
  readonlyIds?: ReadonlySet<string>
}

/** Selection reader adapter: docs / PDF / web pages each implement it; the controller does not guess the DOM structure */
export type SurfaceSelectionReader = (
  root: HTMLElement,
  range: Range,
  geometry: { caretX: number; caretY: number },
) => SurfaceSelection | null

interface Opts {
  /** Body root: the selection must sit inside it to count */
  rootRef: RefObject<HTMLElement | null>
  /** Source text of this content (the default reader uses it to map the range) */
  content: string
  /** Render result: when it changes the body DOM changes, and the mouseup listener is reattached */
  html?: string
  store: SurfaceAnnotationStore
  /** Selection reader; defaults to the doc reader (docSelection) */
  read?: SurfaceSelectionReader
  /** Tab context needed for AI gloss; absent leaves the gloss panel manual-only */
  aiContext?: (term: string, occurrence?: number) => UnderstandTabContext
  onToast?: (msg: string) => void
  /** Whether the term can still be annotated; defaults to canAnnotate(root, term) */
  validateTerm?: (term: string) => boolean
  /** Force reattachment of document listeners when the root element changes (e.g. an iframe document became ready) */
  rebindKey?: unknown
}

/** Cumulative offset of a nested frame document viewport relative to the top host viewport */
function hostOffsetOfDocument(doc: Document): { x: number; y: number } {
  let x = 0
  let y = 0
  let cur: Document | null = doc
  let guard = 0
  while (cur && cur !== document && guard++ < 8) {
    const frame = cur.defaultView?.frameElement as HTMLElement | null
    if (!frame) break
    const r = frame.getBoundingClientRect()
    x += r.left + (frame.clientLeft || 0)
    y += r.top + (frame.clientTop || 0)
    cur = frame.ownerDocument
  }
  return { x, y }
}

function toHostSurface(surface: SurfaceSelection, doc: Document): SurfaceSelection {
  if (doc === document) return surface
  const off = hostOffsetOfDocument(doc)
  if (!off.x && !off.y) return surface
  return {
    ...surface,
    anchorTop: surface.anchorTop + off.y,
    anchorBottom: surface.anchorBottom + off.y,
    anchorLeft: surface.anchorLeft + off.x,
    caretX: surface.caretX + off.x,
    caretY: surface.caretY + off.y,
  }
}

export function useSurfaceSelection({
  rootRef,
  content,
  html,
  store,
  read,
  aiContext,
  onToast,
  validateTerm,
  rebindKey,
}: Opts) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [menu, setMenu] = useState<SurfaceSelection | null>(null)
  const {
    setOpen: setMenuOpen,
    mounted: menuMounted,
    closing: menuClosing,
  } = usePresence()
  /** Follow-up panel: which gloss it is following up on */
  const [chat, setChat] = useState<{
    annoId: string
    glossId: string
    term: string
    tab: UnderstandTabContext
    anchor?: { x: number; y: number }
  } | null>(null)

  /** The adapter may be a new arrow function each round: keep it in a ref to avoid reattaching the mouseup listener repeatedly */
  const storeRef = useRef(store)
  storeRef.current = store
  const readRef = useRef<SurfaceSelectionReader | null>(read ?? null)
  readRef.current = read ?? null
  const validateRef = useRef(validateTerm ?? null)
  validateRef.current = validateTerm ?? null
  const toastRef = useRef(onToast)
  toastRef.current = onToast
  const aiRef = useRef<((term: string, occurrence?: number) => UnderstandTabContext) | undefined>(aiContext)
  aiRef.current = aiContext

  const toast = (msg: string) => toastRef.current?.(msg)

  const cannot = (term: string): boolean => {
    if (validateRef.current) {
      const ok = validateRef.current(term)
      if (!ok) toast('选中的内容里没有可注解的文字')
      return !ok
    }
    if (!term) {
      toast('选中的内容里没有可注解的文字')
      return true
    }
    const root = rootRef.current
    if (!root || !canAnnotate(root, term)) {
      toast(t('该词已不在正文中，无法注解'))
      return true
    }
    return false
  }

  const dismiss = () => {
    setMenuOpen(false)
    const root = rootRef.current
    const doc = root?.ownerDocument ?? document
    doc.defaultView?.getSelection()?.removeAllRanges()
  }

  const openMenu = (selection: SurfaceSelection) => {
    setMenu(selection)
    setMenuOpen(true)
  }

  // Select text → popup menu. Bound to the root's own document: host content uses the app
  // document; iframe surfaces (HTML preview / EPUB chapters) use their frame document. Dragging
  // from the body and releasing outside it are both caught.
  useEffect(() => {
    const initialDoc = rootRef.current?.ownerDocument ?? document
    const onUp = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return
      // Right-click has its own menu (copy / paste / locate source); the two would stack if both popped at once
      if (e.button !== 0) return
      const rootNow = rootRef.current
      const docNow = rootNow?.ownerDocument ?? initialDoc
      const winNow = docNow.defaultView ?? window
      winNow.setTimeout(() => {
        const root = rootRef.current
        if (!root) return
        const sel = (root.ownerDocument.defaultView ?? window).getSelection()
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
          setMenuOpen(false)
          return
        }
        const range = sel.getRangeAt(0)
        if (!root.contains(range.commonAncestorContainer)) {
          setMenuOpen(false)
          return
        }
        const reader = readRef.current
        let surface = reader
          ? reader(root, range, { caretX: e.clientX, caretY: e.clientY })
          : docSelection(root, range, content, { caretX: e.clientX, caretY: e.clientY })
        if (!surface) {
          setMenuOpen(false)
          return
        }
        surface = toHostSurface(surface, root.ownerDocument)
        openMenu(surface)
      }, 0)
    }
    initialDoc.addEventListener('mouseup', onUp)
    return () => initialDoc.removeEventListener('mouseup', onUp)
    // content and html share the same source (html is rendered from it)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, content, rebindKey])

  // Dismiss on outside click / scroll / Esc (the gloss panel and follow-up window manage their own closing).
  // Listen on both the app document and the root's own document so iframe surfaces close their menu too.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return
      setMenuOpen(false)
    }
    const onScroll = (e: Event) => {
      // Scrolling inside the menu (tip scroll) does not count as 'the view moved'
      if (menuRef.current?.contains(e.target as Node)) return
      setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setMenuOpen(false)
    }
    const docs = new Set<Document>([document])
    const rootDoc = rootRef.current?.ownerDocument
    if (rootDoc) docs.add(rootDoc)
    const wins = new Set<Window>([window])
    for (const d of docs) {
      d.addEventListener('mousedown', onDown)
      d.addEventListener('keydown', onKey)
      if (d.defaultView) wins.add(d.defaultView)
    }
    for (const w of wins) {
      w.addEventListener('scroll', onScroll, true)
      w.addEventListener('keydown', onKey)
    }
    return () => {
      for (const d of docs) {
        d.removeEventListener('mousedown', onDown)
        d.removeEventListener('keydown', onKey)
      }
      for (const w of wins) w.removeEventListener('scroll', onScroll, true)
      for (const w of wins) w.removeEventListener('keydown', onKey)
    }
  }, [setMenuOpen, rebindKey])

  // Menu appears next to the selection: horizontally from its left edge, vertically 8px below the bottom edge first, flipping up and clamping to the viewport if it does not fit
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el || !menu) return
    const menuW = el.offsetWidth
    const menuH = el.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight
    const left = Math.min(Math.max(8, menu.anchorLeft), Math.max(8, vw - menuW - 8))
    let top = menu.anchorBottom + 8
    if (top + menuH > vh - 8) top = menu.anchorTop - menuH - 8
    top = Math.min(Math.max(8, top), Math.max(8, vh - menuH - 8))
    el.style.left = `${left}px`
    el.style.top = `${top}px`
  }, [menu, menuMounted])

  // Number keys trigger menu items: press the number matching the on-screen item
  useSelectionMenuHotkeys(menuRef, Boolean(menu), rootRef.current?.ownerDocument ?? null)

  const saveAnnotation = (
    term: string,
    body: string,
    style?: AnnotationStyle,
    occurrence?: number,
    anchor?: AnnotationAnchor,
    existingId?: string,
  ): void => {
    storeRef.current.save({
      term,
      body,
      style,
      occurrence: occurrence ?? 0,
      anchor: anchor ?? { type: 'term', term, occurrence: occurrence ?? 0 },
      existingId,
    })
  }

  const annotationOf = (id: string): Annotation | undefined => findAnnotationById(storeRef.current.annotations, id)

  const openTip = (id: string, level: 1 | 2 = 1): boolean => {
    const root = rootRef.current
    const span = root?.querySelector<HTMLElement>(`.moji-anno[data-anno-id="${id}"]`)
    if (!span) {
      toast(t('这条标记不在当前视图里'))
      return false
    }
    showAnnotationPopup(span, level)
    return true
  }

  /** Generate an AI gloss and set it as this spot's current gloss (shared by the secondary page's 'AI generate' and selection 'understand') */
  const generateGlossById = async (id: string): Promise<void> => {
    const anno = annotationOf(id)
    if (!anno) return
    const tab = aiRef.current?.(anno.term, anno.occurrence ?? 0)
    if (!tab) {
      toast(t('这里暂不能 AI 释义'))
      return
    }
    try {
      const { body, kind } = await generateUnderstandGloss({
        request: { term: anno.term, tab },
        onWrite: () => {},
      })
      const latest = annotationOf(id)
      if (!latest || !body.trim()) return
      const gloss = createGloss({ body: body.trim(), kind, source: 'ai' })
      const next = withGloss(latest, gloss)
      storeRef.current.update(latest.global === true ? next : withPrimaryGloss(next, gloss.id))
    } catch (err) {
      toast(err instanceof Error ? err.message : t('生成释义失败，请重试'))
      throw err
    }
  }

  /**
   * Open the tip after a new mark: the store persists first, then the body re-renders the span; both
   * steps are async. Poll meanwhile, and once the span is present open the required level (understand
   * = level 1 and generate, note = level 2).
   */
  const openCreated = (anchor: AnnotationAnchor, level: 1 | 2, ai: boolean): void => {
    const wanted = annotationAnchorKey(anchor)
    let storeTries = 0
    const waitStore = () => {
      const anno = storeRef.current.annotations.find(
        (a) => annotationAnchorKey(annotationAnchorOf(a)) === wanted,
      )
      if (!anno) {
        if (storeTries++ < 40) window.setTimeout(waitStore, 16)
        return
      }
      const id = annotationDomKey(anno)
      let domTries = 0
      const waitDom = () => {
        const span = rootRef.current?.querySelector<HTMLElement>(`.moji-anno[data-anno-id="${id}"]`)
        if (!span) {
          if (domTries++ < 30) window.requestAnimationFrame(waitDom)
          else toast(t('这条标记不在当前视图里'))
          return
        }
        showAnnotationPopup(span, level)
        if (ai) void generateGlossById(id).catch(() => {})
      }
      window.requestAnimationFrame(waitDom)
    }
    window.setTimeout(waitStore, 0)
  }

  /**
   * Legacy entry compat: vim / topology cards / stats bar all call it as 'open gloss'.
   * Glosses now live in the hover card, so this just reveals that card.
   */
  const openGloss = (id: string, _term: string, _mode: GlossOpenMode, _anchor?: { x: number; y: number }) => {
    openTip(id)
  }

  // vim / other commands open glosses here: look up by id, then by anchor back to the same mark
  useEffect(() => {
    setGlossOpener((target) => {
      const list = storeRef.current.annotations
      const anno =
        (target.id ? findAnnotationById(list, target.id) : undefined) ??
        (target.anchor
          ? list.find((a) => annotationAnchorKey(annotationAnchorOf(a)) === annotationAnchorKey(target.anchor!))
          : undefined)
      if (!anno) {
        toast(t('这条标记已经不在了，请重新划选'))
        return
      }
      openTip(annotationDomKey(anno))
    })
    return () => setGlossOpener(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * What each action really does: this single action semantics is shared by all file browser pages.
   * - Understand: mark + AI gloss (if a mark exists, generate directly, no duplicate mark)
   * - Note: mark + open the secondary page to manage glosses
   * - Mark: if the selection already has a mark, open its hover card; otherwise create an empty mark
   */
  const runAction = (key: MenuAction['key']): void => {
    if (!menu) return
    const picked = menu
    const term = picked.term ?? ''
    const targets = picked.targets ?? []
    dismiss()
    if (!term) return
    const hitTarget = targets.find((target) => annotationOf(target.id))
    const hit = hitTarget ? annotationOf(hitTarget.id) : undefined
    const plan = planSelectionAction({
      key,
      term,
      ...(hit ? { existingId: annotationDomKey(hit) } : {}),
      ...(hitTarget?.globalFallback ? { onGlobalFallback: true } : {}),
    })
    if (!plan) return
    if (plan.type === 'open') {
      openTip(plan.id, plan.level)
      if (plan.ai) void generateGlossById(plan.id).catch(() => {})
      return
    }
    if (cannot(term)) return
    saveAnnotation(term, '', undefined, picked.occurrence ?? 0, picked.anchor)
    if (plan.toast) {
      toast(t(plan.toast))
      return
    }
    openCreated(picked.anchor, plan.level, plan.ai)
  }

  /**
   * All hover-card actions: the card reads the latest annotation itself (lookup), and reads again to
   * refresh after an action writes. Gloss add/remove/edit and primary-gloss switch then need no second
   * React panel.
   */
  const annotationActions = useMemo<AnnotationActions>(
    () => ({
      lookup: (id) => annotationOf(id),
      isReadOnly: (id) => storeRef.current.readonlyIds?.has(id) === true,
      globalSupported: true,
      addGloss: (id, body) => {
        const anno = annotationOf(id)
        if (!anno || !body.trim()) return
        const gloss = createGloss({ body: body.trim(), kind: guessGlossKind(body), source: 'manual' })
        // Local mark: the newly added gloss becomes this spot's current gloss, skipping the 'set current' step;
        // a global mark's primary gloss is not swapped automatically, to avoid changing the whole body's fallback gloss on add
        const next = withGloss(anno, gloss)
        storeRef.current.update(anno.global === true ? next : withPrimaryGloss(next, gloss.id))
      },
      updateGloss: (id, glossId, body) => {
        const anno = annotationOf(id)
        const gloss = anno ? glossesOf(anno).find((g) => g.id === glossId) : undefined
        if (!anno || !gloss || !body.trim()) return
        storeRef.current.update(withGloss(anno, { ...gloss, body: body.trim() }))
      },
      deleteGloss: (id, glossId) => {
        const anno = annotationOf(id)
        if (anno) storeRef.current.update(withoutGloss(anno, glossId))
      },
      setPrimary: (id, glossId) => {
        const anno = annotationOf(id)
        if (anno) storeRef.current.update(withPrimaryGloss(anno, glossId))
      },
      setFirst: (id, glossId) => {
        const anno = annotationOf(id)
        if (!anno) return
        // Set first gloss = make it the global fallback; the global mark must also be enabled for it to take effect
        const picked = withFirstGloss(anno, glossId)
        storeRef.current.update(picked.global === true ? picked : withGlobalMark(picked))
      },
      generateGloss: (id) => generateGlossById(id),
      toggleGlobal: (id, next) => {
        const anno = annotationOf(id)
        if (!anno) return
        storeRef.current.update(next ? withGlobalMark(anno) : withoutGlobalMark(anno))
        toast(
          next
            ? t('已开启全局标记：没有单独标记的同词都会显示第一释义')
            : t('已关闭全局标记，只剩这一处'),
        )
      },
      unmark: (id) => {
        storeRef.current.remove(id)
        toast(t('已取消标记'))
      },
      followUp: (id, glossId, at) => {
        const anno = annotationOf(id)
        if (!anno) return
        const tab = aiRef.current?.(anno.term, anno.occurrence ?? 0)
        if (!tab) {
          toast(t('这里暂不能追问'))
          return
        }
        setChat({ annoId: id, glossId, term: anno.term, tab, ...(at ? { anchor: at } : {}) })
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.annotations, store.readonlyIds],
  )

  // When the gloss list / primary gloss changes elsewhere (follow-up panel, undo, etc.), open hover cards refresh along with it
  useEffect(() => {
    refreshAnnotationPopup()
  }, [store.annotations])

  const writeGloss = (anno: Annotation, glossId: string, patch: Partial<Gloss>): void => {
    const list = glossesOf(anno)
    const at = list.findIndex((g) => g.id === glossId)
    if (at < 0) return
    const updated = withGloss(anno, { ...list[at]!, ...patch })
    storeRef.current.update(updated)
  }

  const chatAnno = chat ? annotationOf(chat.annoId) : undefined
  const chatGloss = chatAnno ? glossesOf(chatAnno).find((g) => g.id === chat?.glossId) : undefined

  const chatPanel: ReactNode =
    chat && chatAnno && chatGloss ? (
      <UnderstandChatPanel
        term={chat.term}
        tabLabel={chat.tab.title}
        request={{ term: chat.term, tab: chat.tab }}
        explanation={chatGloss.body}
        {...(chatGloss.thread ? { initialThread: chatGloss.thread } : {})}
        {...(chat.anchor ? { anchor: chat.anchor } : {})}
        onPersist={(patch) => writeGloss(chatAnno, chatGloss.id, patch)}
        onClose={() => setChat(null)}
      />
    ) : null

  const overlay: ReactNode = menuMounted ? (
    <SelectionMenuPopup
      menu={menu}
      menuRef={menuRef}
      menuClosing={menuClosing}
      runAction={runAction}
      onClose={dismiss}
    />
  ) : null

  return {
    menu,
    menuRef,
    menuMounted,
    menuClosing,
    overlay,
    chatPanel,
    annotationActions,
    openMenu,
    dismiss,
    openGloss,
  }
}