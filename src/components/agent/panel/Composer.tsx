/**
 * Input area: the whole card (attachment column + textarea + bottom tool bar), plus the
 * structured forms and unconfigured-Key notices above the card.
 *
 * State lives in useComposer.ts (draft and attachments), menu in usePlusMenu.tsx / PlusMenu.tsx,
 * wiring in useComposerUi.ts; this file only draws and connects.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, Bot, Square } from 'lucide-react'
import type { AskAnswers, AskFormPayload } from '../../../agent/tools'
import type { PendingImage } from '../../../agent/types'
import type { QueuedMessage } from '../../../learn/agentQueue'
import ModelPicker from '../ModelPicker'
import { AskFormCard } from './AskFormCard'
import { FileChip, ImageThumb } from './Images'
import MicButton from './MicButton'
import { PlusMenu } from './PlusMenu'
import type { SessionMenu } from './sessionMenuTypes'
import { QueuedMessages } from './QueuedMessages'
import type { ComposerApi } from './useComposer'
import { beginVoiceTyping, expandChipTokens, placeCaretEnd, serializeEditable, type VoiceTyping } from '../../../lib/composerDoc'
import { usePushToTalk } from '../../../lib/voice/usePushToTalk'
import { openChipRef, payloadOfChipAttr, registerDocChipTarget } from '../../../lib/docChip'
import { buildChipHtml, escapeHtml, splitChips } from '../../../lib/chipSyntax'
import { t } from '../../../i18n'

export interface ComposerProps {
  composer: ComposerApi
  /** Lock the input area (non-communicative voice work session): editing and sending both off, only stop remains */
  locked?: boolean
  /**
   * The "+" menu: state machine in usePlusMenu, drawn here only.
   * Split into individual props (rather than passing the whole object down) to dodge the react
   * (refs) false positive, see the note below.
   */
  menuMounted: boolean
  menuClosing: boolean
  menuOpen: boolean
  panelMount: (el: HTMLDivElement | null) => void
  buttonMount: (el: HTMLButtonElement | null) => void
  toggle: () => void
  plusButtonClass: string
  /** "+" menu: file entry (provided by useComposer) */
  onAttach: () => void
  /** "+" menu: compact the current conversation (available when agent is idle) */
  onCompact: () => void
  /** "+" menu → Conversations submenu: private chat session switcher */
  sessionMenu?: SessionMenu
  /** agent / work busy, compact entry grayed out */
  compactDisabled?: boolean
  /** Compacting in progress */
  compacting?: boolean
  running: boolean
  hasKey: boolean
  /** Current provider's display name, used only for the "not configured" hint */
  providerLabel: string
  /**
   * Structured form waiting to answer (started by api.ask): shown above the input box, the
   * sandbox stays blocked until submission. The id identifies this form instance (key changes
   * on reopening a form, old answers do not mix).
   */
  ask: { id: string; form: AskFormPayload } | null
  onAskSubmit: (answers: AskAnswers) => void
  onAskCancel: () => void
  /** Model selector changed: the host recomputes the token ring from this */
  onModelChanged: () => void
  onStop: () => void
  /** Open the thumbnail in the input box to see the large image */
  onOpenPreview: (image: PendingImage) => void
  /**
   * Sub-session mode: the panel is viewing a sub-agent session. The input box is disabled (the
   * sub-session only accepts the mentor's dispatch); mentor-domain controls such as the "+"
   * menu and model selector are hidden too; "Stop" stays — stopping aborts the whole round and
   * cascades to abort the running sub-agent.
   */
  workMode?: { name: string; running: boolean }
  /** Sub-agent session entry (button + popup list), inserted to the left of the model selector; not rendered when there are no sessions */
  workSlot?: ReactNode
  /** Current Agent's role / work strategy entry: inserted to the right of the model selector, same row as voice */
  strategySlot?: ReactNode
  /** Message list locator button entry: inserted to the right of the "+" menu */
  msgNavSlot?: ReactNode
  /** Whether this panel is the visible tab (with resident keepalive, hidden panels do not register the chip landing, see the chipHover effect) */
  active?: boolean
  /**
   * Wait queue (the messages sent while the agent was running, see learn/agentQueue): drawn
   * above the input card. The queue itself lives in the host per session — this only draws it
   * and reports the two actions upward.
   */
  queue: QueuedMessage[]
  /** Withdraw one entry from the queue */
  onQueueDrop: (id: string) => void
  /** Send one queue entry immediately (if the current round is still running, it is aborted first) */
  onQueueSendNow: (id: string) => void
  /** Drag hover: highlight the input box, telling the user "drop it here" */
  dragOver: boolean
  onDragOver: (e: React.DragEvent) => void
  onDragLeave: () => void
  onDrop: (e: React.DragEvent) => void
}

export function Composer(props: ComposerProps) {
  /*
   * All split into local variables before entering JSX: the composer has a mount callback handed
   * to the textarea's ref attribute, and once the react(refs) rule sees `composer.xxx` in a
   * ref position, it treats the whole composer as a ref (every later composer.yyy then reports
   * "ref accessed during render"). Splitting removes that.
   */
  const {
    locked,
    composer,
    menuMounted,
    menuClosing,
    menuOpen,
    panelMount,
    buttonMount,
    toggle,
    plusButtonClass,
    onAttach,
    onCompact,
    sessionMenu,
    compactDisabled,
    compacting,
    running,
    hasKey,
    providerLabel,
    ask,
    onAskSubmit,
    onAskCancel,
    onModelChanged,
    onStop,
    onOpenPreview,
    workMode,
    workSlot,
    strategySlot,
    msgNavSlot,
    /** Whether this panel is the visible tab (with resident keepalive, hidden panels do not register the chip landing, see the effect above) */
    active = true,
    queue,
    onQueueDrop,
    onQueueSendNow,
    dragOver,
    onDragOver,
    onDragLeave,
    onDrop,
  } = props
  const { value, images, files, submit, setValue, pasteImages, removeImage, removeFile, clearAttachments } = composer
  /** Non-communicative voice: the whole input area locked — send and Enter both intercepted (stop key works as usual) */
  const doSubmit = locked ? () => {} : () => submit()
  /**
   * Anything in the input box (text or attachment)? Whether the send button draws and is
   * clickable depends on it. Attachments count too — a single image with no text still sends
   * (see useComposer's submit).
   */
  const hasDraft = value.trim() !== '' || images.length > 0 || files.length > 0

  /**
   * The input box's own ref: after a menu item is picked or Esc closes, focus returns to the
   * editing area (picking a menu item moves focus to the button; once the menu unmounts focus
   * falls into the body — next typing needs a click on the box first).
   */
  const editorRef = useRef<HTMLDivElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const editorMount = (el: HTMLDivElement | null) => {
    composer.editorMount(el)
    editorRef.current = el
  }

  /**
   * Voice-input landing locator: **one Composer creates only one**.
   * It remembers "which text node this segment landed in, from which character"; a new instance
   * every render means the next update cannot find the old landing spot and re-inserts the whole
   * segment (duplicated text).
   */
  const voiceTypingRef = useRef<VoiceTyping | null>(null)
  const makeVoiceSink = useCallback((): VoiceTyping | null => {
    const el = editorRef.current
    if (!el) return null
    if (!voiceTypingRef.current) voiceTypingRef.current = beginVoiceTyping(el)
    return voiceTypingRef.current
  }, [])

  /** Do not expand chips during IME composition (it would interrupt the IME); the composition end passes onEdit again */
  const composingRef = useRef(false)

  /** After any edit (typing, paste, accepting completion, dragging into the tab), sync the mirror once: placeholder and send button both read it */
  const onEdit = () => {
    const el = editorRef.current
    if (!el) return
    // A fully typed/pasted #[{…}] turns into a chip in place (programmatic DOM change does not trigger input, no re-entry)
    if (!composingRef.current) expandChipTokens(el)
    setValue(serializeEditable(el))
  }

  /** Hold Space in the focused input to start voice recognition; a short tap still inserts one space */
  const pushToTalk = usePushToTalk({
    enabled: !workMode && !locked,
    onInsertSpace: () => {
      const el = editorRef.current
      if (!el) return
      el.focus()
      document.execCommand('insertText', false, ' ')
      onEdit()
    },
  })

  /** External clear (send, Esc) goes through setValue(''): mirror resets to zero; the editing area is cleared here too */
  useEffect(() => {
    if (value !== '') return
    const el = editorRef.current
    if (el && el.innerHTML !== '') el.innerHTML = ''
  }, [value])

  /**
   * Registered as the tab landing: after a document-area tab is actually dragged out, dropping
   * on the input card becomes a reference (expanded by the registered path info on send, see
   * lib/composerDoc). Sub-session mode does not register — the input box there is read-only.
   * Hover highlight uses local state: setState bails itself when the value is unchanged, no
   * per-frame re-render while the pointer is pressed.
   */
  const [chipHover, setChipHover] = useState(false)
  useEffect(() => {
    // The registered landing is the whole input card (attachment column and tool bar count too), not just the body block.
    // After keepalive all tabs' panels are resident — **only the visible one** can register:
    // The landing is a module-level single slot: last registrant wins; if a hidden panel grabs it, the chip cannot be dragged into the visible input box.
    const el = cardRef.current
    if (!el || workMode || !active) return
    registerDocChipTarget({
      el,
      hover: setChipHover,
      receive: (doc) => {
        const box = editorRef.current
        if (!box) return
        placeCaretEnd(box)
        document.execCommand('insertHTML', false, buildChipHtml(doc))
        box.dispatchEvent(new Event('input', { bubbles: true }))
      },
    })
    return () => registerDocChipTarget(null)
  }, [workMode, active])

  /** Paste: images go the attachment route; text is flattened in, and complete #[{…}] among it land directly as chips */
  const onPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const data = e.clipboardData
    if (!data) return
    if ([...data.items].some((it) => it.kind === 'file' && it.type.startsWith('image/'))) {
      pasteImages(e)
      return
    }
    const text = data.getData('text/plain')
    if (!text) return
    e.preventDefault()
    const html = splitChips(text)
      .map((seg) =>
        seg.kind === 'text' ? escapeHtml(seg.text).split('\n').join('<br>') : buildChipHtml(seg.payload),
      )
      .join('')
    document.execCommand('insertHTML', false, html)
  }

  /**
   * Copy / cut: take over when the selection contains a chip — if only the display name is
   * carried out, the reference breaks. Per serialize's rules, expand the chip to #[{…}] before
   * placing it on the clipboard; pasting back into the box (or sending) still keeps a complete
   * reference. Plain-text selection goes through the browser default, not intercepted.
   */
  const onCopyCut = (e: React.ClipboardEvent<HTMLDivElement>, cut: boolean) => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return
    const holder = document.createElement('div')
    holder.appendChild(sel.getRangeAt(0).cloneContents())
    if (!holder.querySelector('[data-moji-doc-chip]')) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', serializeEditable(holder))
    if (cut) document.execCommand('delete')
  }

  /** Click a chip in the input box: open the document it references (the chip is "one whole"; clicking it = looking at it) */
  const onEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target
    if (!(target instanceof Element)) return
    const chip = target.closest('[data-moji-doc-chip]')
    if (!chip || !editorRef.current?.contains(chip)) return
    const payload = payloadOfChipAttr(chip.getAttribute('data-chip'))
    if (payload) openChipRef(payload)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (pushToTalk.onKeyDown(e)) return
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      e.stopPropagation()
      editorRef.current?.blur()
      return
    }
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      // contenteditable's default Enter inserts a div wrapper, and serialization would need another layer of accounting — both keys are intercepted and inserted ourselves
      if (e.shiftKey) document.execCommand('insertLineBreak')
      else doSubmit()
    }
  }

  return (
    <>
      {/* Structured form (api.ask): stacked above the input box, the sandbox waits until submission */}
      {ask && (
        <AskFormCard key={ask.id} form={ask.form} onSubmit={onAskSubmit} onCancel={onAskCancel} />
      )}

      {!hasKey && (
        <div className="mb-2 rounded-lg border border-seal/25 bg-seal/5 px-2.5 py-1.5 text-[11.5px] text-seal-deep">
          {t('No API Key configured for "{0}" yet — fill it in under the top-bar Settings (you can switch providers there too).', providerLabel)}
        </div>
      )}

      {/*
        Same look as the target-creation page:
        the whole card = a taller input box + a bottom toolbar (no divider).
        Bottom right: model selector then the round send button.

        This outer relative layer is the common positioning anchor for both: the waiting
        queue above (in-flow, placeholder) and the card itself. The '+' menu grows above the
        whole block with bottom-full; the queue is in-flow, so the overlay never presses on it.
      */}
      <div className="relative">
      {/*
        Waiting queue: messages sent while the agent is running land here, just above the
        input card — what I'm about to say (input) next to what I've said but haven't reached yet (queue).
      */}
      <QueuedMessages items={queue} onDrop={onQueueDrop} onSendNow={onQueueSendNow} />
      <div
        ref={cardRef}
        data-private-composer
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={`rounded-2xl border bg-transparent shadow-sm transition ${
          dragOver || chipHover
            ? 'border-seal/60 ring-2 ring-seal/20'
            : 'border-line focus-within:border-seal/50 focus-within:ring-2 focus-within:ring-seal/10'
        }`}
      >
        {/*
          Attachments sit **above the text input**, in a horizontal strip, so the input box
          opens upward as a whole; the text area does not jump once attachments are pinned.
          The horizontal scrollbar is hidden (moji-scroll-x); scroll wheel or trackpad
          swipe turns the strip.

          Images and files share one strip: to the user both are things to send together;
          two rows only make the input box taller. They differ in looks — image thumbnails, file names.
        */}
        {(images.length > 0 || files.length > 0) && (
          <div className="flex items-center gap-2 border-b border-line/60 px-2.5 py-2">
            <div className="moji-scroll-x flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">
              {images.map((img) => (
                <ImageThumb
                  key={img.id}
                  image={img}
                  onOpen={() => onOpenPreview(img)}
                  onRemove={() => removeImage(img.id)}
                />
              ))}
              {files.map((file) => (
                <FileChip key={file.id} file={file} onRemove={() => removeFile(file.id)} />
              ))}
            </div>
            <button
              type="button"
              onClick={clearAttachments}
              title={t('Remove all attachments')}
              className="shrink-0 rounded-md px-1.5 py-1 text-[10.5px] text-ink-faint transition hover:bg-line/60 hover:text-ink"
            >
              {t('Clear')}
            </button>
          </div>
        )}

        {/*
          The input is a contenteditable: a dropped tab must land as an **element** (deletable as a
          whole, not split apart for editing); a textarea can't hold the second shape. It is uncontrolled
          — the real body lives in the DOM; composer.value is just the serialized mirror synced after each
          edit (placeholder and send button read it; on send tabs have expanded to path info, see serializeEditable in lib/composerDoc).
        */}
        <div className="relative">
          {/* After clearing, Chromium leaves a <br> as the cursor anchor, so the placeholder checks trim, not the empty string */}
          {value.trim() === '' && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-2.5 max-w-full truncate text-[13px] leading-relaxed text-ink-faint"
            >
              {workMode
                ? t('The work layer only accepts dispatches from its role—return to the role chat to assign tasks.')
                : running
                  ? // Running: explain what sending now does — it queues, the user isn't holding a key
                    t('The tutor is replying… sending now puts this in the queue; it goes out once the reply finishes')
                  : locked
                    ? t('Work session: driven by workflows and role dispatches, not direct chat')
                    : t('Ask the Super Tutor… (drop files, tabs, or images)')}
            </span>
          )}
          <div
            ref={editorMount}
            contentEditable={!workMode && !locked}
            role="textbox"
            aria-multiline="true"
            spellCheck={false}
            suppressContentEditableWarning
            onInput={onEdit}
            onPaste={onPaste}
            onCopy={(e) => onCopyCut(e, false)}
            onCut={(e) => onCopyCut(e, true)}
            onCompositionStart={() => {
              composingRef.current = true
            }}
            onCompositionEnd={() => {
              composingRef.current = false
              onEdit()
            }}
            onClick={onEditorClick}
            onKeyDown={onKeyDown}
            onKeyUp={pushToTalk.onKeyUp}
            onBlur={pushToTalk.onBlur}
            className={
              'block max-h-56 min-h-[42px] w-full overflow-y-auto rounded-t-2xl bg-transparent px-3.5 pt-2.5 pb-2 text-[13px] leading-relaxed text-ink outline-none ' +
              (workMode ? 'cursor-not-allowed opacity-55' : '')
            }
          />
        </div>

        <div className="flex items-center gap-2 rounded-b-2xl px-2.5 py-2">
          {/*
            The '+' at the lower left: opening it pops an equal-width menu **above** the input box.
            The menu is absolutely positioned (no layout), so the input does not jump when it opens.

            It **must render in this row** (PlusMenu renders panel + button; the button is in-flow): the
            panel anchors to the outer relative layer, while the button is the flex row's first child —
            outside the card the button falls above it (that was the 2026-09 panel/ split misplacement).
            Hidden in sub-session mode: those actions belong to the tutor domain.
          */}
          <div className="flex shrink-0 items-center gap-0.5">
            {!workMode && (
              <PlusMenu
                menuMounted={menuMounted}
                menuClosing={menuClosing}
                menuOpen={menuOpen}
                panelMount={panelMount}
                buttonMount={buttonMount}
                toggle={toggle}
                plusButtonClass={plusButtonClass}
                onAttach={onAttach}
                onCompact={onCompact}
                sessionMenu={sessionMenu}
                compactDisabled={compactDisabled}
                compacting={compacting}
              />
            )}
            {msgNavSlot}
          </div>
          {workMode && (
            <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-ink-faint">
              <Bot size={13} className="shrink-0 text-seal" />
              <span className="truncate font-medium text-ink-soft">{workMode.name}</span>
              <span className="shrink-0">· {t('sub-session is read-only')}</span>
            </span>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            {workSlot}
            {!workMode && <ModelPicker onChanged={onModelChanged} />}
            {!workMode && strategySlot}
            {!workMode && (
              <MicButton active={active} makeSink={makeVoiceSink} />
            )}
            {/*
              Rules for the two send-button branches:

              - **Idle**: one solid button (that's the primary action);
              - **Running**: the stop button stays, but when the input has content, an extra
                'queue send' button appears — what the user writes while the tutor answers still
                goes out; it isn't blocked, it's queued for the next round (see learn/agentQueue).
                Don't render it when the input is empty: an empty press does nothing.

              The queue-send button is **deliberately styled differently** (outline + dashed edge +
              faint seal background, distinct from the solid button and the neutral stop button beside
              it): what it sends doesn't start right away but joins the queue. A solid same-looking
              button would read as "the tutor listens the moment you click". The stop button sits
              to its right — the corner-most one is "stop", the action this panel must be hit blind.
            */}
            {running && !workMode && hasDraft && !locked && (
              <button
                type="button"
                title={t('Add to the waiting queue (sent automatically after the current reply)')}
                onClick={doSubmit}
                className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg border border-dashed border-seal/60 bg-seal/5 text-seal-deep shadow-none transition hover:border-seal hover:bg-seal/15 disabled:pointer-events-none disabled:opacity-35"
              >
                <ArrowUp size={15} />
              </button>
            )}
            {running ? (
              <button
                type="button"
                title={t('Stop')}
                onClick={onStop}
                className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-paper text-ink-soft shadow-sm transition hover:border-seal/50 hover:text-seal"
              >
                <Square size={13} />
              </button>
            ) : !locked ? (
              <button
                type="button"
                title={t('Send (Enter)')}
                onClick={doSubmit}
                disabled={!!workMode || !hasDraft}
                className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-paper shadow-sm transition hover:bg-ink-strong disabled:pointer-events-none disabled:opacity-35"
              >
                <ArrowUp size={15} />
              </button>
            ) : null}
          </div>
        </div>
      </div>
      </div>
    </>
  )
}
