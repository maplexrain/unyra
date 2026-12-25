/**
 * Composer state: draft text, pending images and files, dragged-in items, send (including handoff).
 *
 * 'Pending' is the key word here: attachments live **in memory only** (see PendingImage in
 * agent/types) — pasted in, not persisted, not in the resource library; they are re-stored by
 * learn/useAgent only on actual send. So releasing preview URLs and clearing on unmount both
 * live here. What draws it is Composer.tsx; the menu is PlusMenu.tsx.
 *
 * Sending is **no longer disabled** while the mentor is running: the message goes into the wait
 * queue (see learn/agentQueue); here the attachment's fate is decided only by onSend's return
 * value — one sent directly releases its preview URL in place; one queued is held by the queue
 * (see submit).
 */

import { useEffect, useRef, useState } from 'react'
import type { PendingFile, PendingImage } from '../../../agent/types'
import { MAX_FILES, pendingFromFile, pendingFromRead } from '../../../learn/attachments'
import type { SendOutcome } from '../../../learn/agentQueue'
import { MAX_IMAGES, MAX_SOURCE_BYTES, makePendingImage, releasePending } from '../../../learn/images'
import { setAgentFocusHandler, setAgentMessenger } from '../../../lib/agentFocus'
import { placeCaretEnd } from '../../../lib/composerDoc'
import { native } from '../../../lib/native'
import { usePresence } from '../../../lib/presence'
import { MENU_EXIT_MS } from './constants'
import { t } from '../../../i18n'

export interface ComposerApi {
  /** Draft text */
  value: string
  setValue: (next: string) => void
  /** Pending images (in memory only) */
  images: PendingImage[]
  setImages: React.Dispatch<React.SetStateAction<PendingImage[]>>
  /** Pending files (text / binary) */
  files: PendingFile[]
  /** Image pasted from the clipboard: does not enter the composer (otherwise it pastes as a string of file names), attachment only */
  pasteImages: (e: React.ClipboardEvent) => void
  /** A batch of files dragged in from outside: both images and text come through this path */
  addDropped: (list: File[]) => Promise<void>
  removeImage: (id: string) => void
  removeFile: (id: string) => void
  /** Clear pending attachments: release preview URLs too (see releasePending) */
  clearAttachments: () => void
  /** The set used by 'More → Files': take a batch of already-arrived files into attachments */
  addPendingFiles: (list: PendingFile[]) => void
  /** 'More → Files': go through the system dialog, read selected files into pending attachments (see PlusMenu) */
  pickAttachment: () => Promise<void>
  /**
   * Send. Hand the attachments over, and **hand their lifecycle over too** (see onSend's return
   * convention): the one sent directly releases its preview URL here; the queued one is left to
   * the queue.
   * textOverride: send with the given text (clicking a next-step suggestion);
   * onlyText: send just this line, without the attachments not yet sent in the composer.
   */
  submit: (textOverride?: string, onlyText?: boolean) => void
  /** Composer (contenteditable) mount callback. The name carries no Ref: see the note below */
  editorMount: (el: HTMLDivElement | null) => void
  /*
   * Three mount callbacks (deliberately not named xxxRef): they register the node onto an
   * internal hook ref; what is passed to the JSX is the function itself. The react(refs) rule
   * treats any identifier with Ref in its name as 'ref access during render', so these are
   * named 'on-mount callback' — the semantics are more accurate too.
   */
  /** The '+' menu button: judge whether the click is on 'our own side' (see PlusMenu) */
  onMenuButtonMount: (el: HTMLButtonElement | null) => void
  /** The popped-up block itself: same as above */
  onMenuPanelMount: (el: HTMLDivElement | null) => void
  menuOpen: boolean
  menuMounted: boolean
  menuClosing: boolean
  setMenuOpen: (next: boolean) => void
}

export interface ComposerOptions {
  /** Whether the current model accepts images (decides whether images can be pasted). See supportsImage in ai/settings */
  vision: boolean
  /**
   * Send. **Returns who takes over the attachments** (see SendOutcome in learn/agentQueue):
   *
   * - `sent`: this one went out directly. The composer releases its preview URL right away — the
   *   transfer reads the File original, the URL serves preview only; keeping it is a memory leak;
   * - `queued`: the mentor is running, this one went into the wait queue. The queue **holds the
   *   attachment** (the image is transferred only when it actually starts running), so here it
   *   must not be released — if released, what goes out when its turn comes is an empty image.
   *
   * This return value is not for show: it is the only criterion for 'who releases the preview
   * URL'; missing one side means either a leak or losing the user's image.
   */
  onSend: (text: string, images: PendingImage[], files: PendingFile[]) => SendOutcome
  /** Hint line (image unsuitable, model does not accept image input, etc.) */
  onNotice: (message: string) => void
  /** Asking actively means wanting the reply: after send return to follow state (see restoreFollow in useScrollFollow) */
  onSent: () => void
  /** Whether active and visible (a keepalive hidden panel does not steal global focus and the message-send handle) */
  active?: boolean
}

export function useComposer({
  vision,
  onSend,
  onNotice,
  onSent,
  active = true,
}: ComposerOptions): ComposerApi {
  const [value, setValue] = useState('')
  /**
   * Pending image attachment. **In memory only** (see PendingImage in agent/types): pasted in,
   * not persisted, not in the resource library; transferred only on actual send (see
   * learn/useAgent).
   * The cost: draft attachments are lost on node switch / app close — the trade-off is that the
   * resource library no longer has unreferenced orphans.
   */
  const [images, setImages] = useState<PendingImage[]>([])
  /**
   * Pending **file** attachment (text / binary; images do not go here, they use the image
   * channel above).
   *
   * Same as images, in memory only: only at the moment of send is it decided whether it enters
   * context and whether it lands in the resource library (see learn/attachments).
   */
  const [files, setFiles] = useState<PendingFile[]>([])
  /**
   * The menu popped up from the '+' at the composer's bottom-left (see PlusMenu).
   *
   * Open state goes through usePresence: on collapse the exit animation plays first, then unmount
   * (same rule as site-wide popovers). The menu has **two levels** (workflow / conversation
   * history each a level); level state lives in PlusMenu.
   */
  const {
    open: menuOpen,
    setOpen: setMenuOpen,
    mounted: menuMounted,
    closing: menuClosing,
  } = usePresence(false, MENU_EXIT_MS)
  const menuBtnRef = useRef<HTMLButtonElement | null>(null)
  /** The popped-up block itself: clicking on it is not 'outside click' (see that effect in PlusMenu) */
  const menuRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLElement | null>(null)
  // The contenteditable div grows with content itself (after reaching max-h it scrolls inside),
  // no longer measures height value by value like a textarea.

  /*
   * Ctrl+Q must 'put the caret in the composer', which lives in the learning area above (see
   * lib/agentFocus). Registering once is enough: the ref identity is stable, the callback reads
   * .current fresh each time.
   *
   * This segment used to live in AgentPanel (missed when splitting into panel/): what is
   * registered is the **composer**; the composer now lives here, so the registration moved over
   * too.
   */
  const submitRef = useRef<() => void>(() => {})

  useEffect(() => {
    if (!active) return
    const disposeFocus = setAgentFocusHandler(() => {
      const el = inputRef.current
      if (!el) return
      // Place the caret at the end: that is the 'continue writing' position; a selected old snippet would be deleted on the first keystroke.
      placeCaretEnd(el)
    })
    const disposeMessenger = setAgentMessenger((msg) => {
      setValue(msg)
      const el = inputRef.current
      if (el) {
        el.textContent = msg
        placeCaretEnd(el)
      }
      window.setTimeout(() => {
        submitRef.current()
      }, 60)
    })
    return () => {
      disposeFocus()
      disposeMessenger()
    }
  }, [active])

  /**
   * Add a batch of images to the pending list.
   *
   * **Memory only here**: keep the File original and one preview object URL; no persist, no
   * resource registration. Transfer is postponed to the actual send moment (see
   * transferPendingImages in learn/useAgent), so images 'pasted then deleted' or 'cannot send
   * without a Key' leave no orphan file in the target resource library.
   *
   * Four gates in order: is it an image → does the model accept images → how many more fit →
   * single size. Any gate failing says one line only, does not interrupt what the user is writing.
   */
  const addImages = (files: File[] | null) => {
    const pics = (files ?? []).filter((f) => f.type.startsWith('image/'))
    if (!pics.length) return
    if (!vision) {
      onNotice(t('The current model does not accept image input — enable "Image" for it in Settings'))
      return
    }
    const room = MAX_IMAGES - images.length
    if (room <= 0) {
      onNotice(t('At most {0} images per message', MAX_IMAGES))
      return
    }
    if (pics.length > room) onNotice(t('At most {0} images — the extras were not added', MAX_IMAGES))
    const added: PendingImage[] = []
    for (const [i, file] of pics.slice(0, room).entries()) {
      // Size is blocked here: waiting to report at send means the user has already written a long line
      if (file.size > MAX_SOURCE_BYTES) {
        onNotice(t('"{0}" is over 12MB and was not added', file.name || t('Pasted image')))
        continue
      }
      added.push(makePendingImage(file, images.length + i))
    }
    if (added.length) setImages((prev) => [...prev, ...added])
  }

  /** Image pasted from the clipboard: does not enter the composer (otherwise it pastes as a string of file names), attachment only */
  const pasteImages = (e: React.ClipboardEvent) => {
    const data = e.clipboardData
    if (!data) return
    const files = [...data.items]
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter((f): f is File => !!f)
    if (!files.length) return
    e.preventDefault()
    addImages(files)
  }

  /**
   * Take in a batch of 'just-arrived files': images merge into the image path (the visual,
   * count and size gates are all in addImages), the rest into the file list. The two entries
   * (More → Files, drag-in from outside) share it.
   */
  const addPendingFiles = (list: PendingFile[]) => {
    if (!list.length) return
    const pics = list.filter((p) => p.image).map((p) => p.image as File)
    if (pics.length) addImages(pics)
    const docs = list.filter((p) => !p.image)
    if (!docs.length) return
    const room = MAX_FILES - files.length
    if (room <= 0) {
      onNotice(t('At most {0} file attachments per message', MAX_FILES))
      return
    }
    if (docs.length > room) onNotice(t('At most {0} file attachments — the extras were not added', MAX_FILES))
    setFiles((prev) => [...prev, ...docs.slice(0, room)])
  }

  /** Dragged-in files: both images and text come through this path (criterion in pendingFromFile) */
  const addDropped = async (list: File[]) => {
    const pending: PendingFile[] = []
    for (const file of list) pending.push(await pendingFromFile(file))
    addPendingFiles(pending)
  }

  /**
   * 'More → Files': go through the system dialog, **no extension filter** set.
   *
   * Content is read by the main process (see readAttach in electron/storage): images as dataUrl,
   * text as body, the rest reports size only. This component only turns it into a pending
   * attachment.
   *
   * (The menu lives in PlusMenu, so this branch is held and used there: pickAttachment is passed
   * down as a prop.)
   */
  const pickAttachment = async () => {
    const res = await native().local.pickAttach()
    if (!res.ok || !res.paths?.length) return
    const pending: PendingFile[] = []
    for (const p of res.paths) {
      const read = await native().local.readAttach(p)
      if (!read.ok) {
        onNotice(t('「{0}」{1}', p.split(/[\\/]/).pop() ?? '', read.error ?? t('Failed to read')))
        continue
      }
      const item = pendingFromRead(read, p)
      if (item) pending.push(item)
    }
    addPendingFiles(pending)
  }

  const removeImage = (id: string) => {
    setImages((prev) => {
      releasePending(prev.filter((img) => img.id === id))
      return prev.filter((img) => img.id !== id)
    })
  }

  const removeFile = (id: string) => setFiles((prev) => prev.filter((f) => f.id !== id))

  /** Clear pending attachments: release preview URLs too (see releasePending) */
  const clearAttachments = () => {
    releasePending(images)
    setImages([])
    setFiles([])
  }

  /**
   * Release preview URLs of attachments not yet sent on unmount.
   *
   * These images are in memory only now; there is no 'disk orphan' to clean (that is the problem
   * delayed transfer solved); but the object URL itself is not reclaimed, and switching
   * conversation, switching goal or closing the panel all reach here.
   *
   * Keep a copy of the current list in a ref: cleanup runs once on unmount; if images were put
   * into deps, every pasted image would run cleanup again.
   */
  const pendingRef = useRef<PendingImage[]>([])
  useEffect(() => {
    pendingRef.current = images
  })
  useEffect(
    () => () => {
      releasePending(pendingRef.current)
    },
    [],
  );

  /**
   * Send: send directly if the mentor is not running; if running, go into the wait queue
   * (decided by the host, see ComposerOptions.onSend) — in other words 'running' is no longer a
   * send-button disable condition: what the user wants to say now, if not said now, will not be
   * said when its turn comes.
   */
  const submit = (textOverride?: string, onlyText = false) => {
    const text = (textOverride ?? value).trim()
    const outgoingImages = onlyText ? [] : images
    const outgoingFiles = onlyText ? [] : files
    // Allow sending attachments with no text either: pasting an image to ask 'what is this problem' or dropping a file to say 'look at this' are common uses
    if (!text && !outgoingImages.length && !outgoingFiles.length) return
    const outcome = onSend(text, outgoingImages, outgoingFiles)
    // The one sent directly: release its preview URL right now (transfer reads the File original, not it).
    // The queued one must not be released — the attachment is still held by the queue, needed when it starts running (see the onSend note).
    if (outcome !== 'queued') releasePending(outgoingImages)
    setValue('')
    // Clicking a suggestion sends just this line: attachments the user has not sent stay in the composer, must not be cleared by the way.
    if (!onlyText) {
      setImages([])
      setFiles([])
    }
    // Asking actively means wanting the reply: wherever it was read just now, return to follow state
    onSent()
  }
  submitRef.current = submit

  return {
    value,
    setValue,
    images,
    setImages,
    files,
    pasteImages,
    addDropped,
    removeImage,
    removeFile,
    clearAttachments,
    addPendingFiles,
    pickAttachment,
    submit,
    editorMount: (el: HTMLDivElement | null) => {
      inputRef.current = el
    },
    onMenuButtonMount: (el: HTMLButtonElement | null) => {
      menuBtnRef.current = el
    },
    onMenuPanelMount: (el: HTMLDivElement | null) => {
      menuRef.current = el
    },
    menuOpen,
    menuMounted,
    menuClosing,
    setMenuOpen,
  }
}
