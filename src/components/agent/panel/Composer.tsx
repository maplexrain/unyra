/**
 * 输入区：整张卡片（附件列 + textarea + 底部工具条），以及卡片上方那几块
 * 结构化表单与未配置 Key 的提示。
 *
 * 状态在 useComposer.ts（草稿与附件）、菜单在 usePlusMenu.tsx / PlusMenu.tsx，
 * 接线在 useComposerUi.tsx；这里只负责画和接。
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
import { QueuedMessages } from './QueuedMessages'
import type { ComposerApi } from './useComposer'
import { beginVoiceTyping, expandChipTokens, placeCaretEnd, serializeEditable, type VoiceTyping } from '../../../lib/composerDoc'
import { openChipRef, payloadOfChipAttr, registerDocChipTarget } from '../../../lib/docChip'
import { buildChipHtml, escapeHtml, splitChips } from '../../../lib/chipSyntax'
import { t } from '../../../i18n'

export interface ComposerProps {
  composer: ComposerApi
  /** 锁住输入区（不可交流声部的工作会话）：编辑与发送都关掉，只留停止 */
  locked?: boolean
  /**
   * 「+」菜单：状态机在 usePlusMenu 里，这里只把它画出来。
   * 拆成一个个 prop（而不是整个对象传下来）是为了绕开 react(refs) 的误报，见下面那段注释。
   */
  menuMounted: boolean
  menuClosing: boolean
  menuOpen: boolean
  panelMount: (el: HTMLDivElement | null) => void
  buttonMount: (el: HTMLButtonElement | null) => void
  toggle: () => void
  plusButtonClass: string
  /** 「+」菜单：文件入口（由 useComposer 提供） */
  onAttach: () => void
  /** 「+」菜单：压缩当前对话（agent 空闲时可用） */
  onCompact: () => void
  /** agent / work 忙，压缩入口置灰 */
  compactDisabled?: boolean
  /** 正在压缩 */
  compacting?: boolean
  running: boolean
  hasKey: boolean
  /** 当前提供商的显示名，仅用于「未配置」提示 */
  providerLabel: string
  /**
   * 待回答的结构化表单（api.ask 发起的）：显示在输入框上方，提交前沙箱一直阻塞着。
   * id 是这一次表单的身份（重开一张表单时 key 换掉，旧答案不会串）。
   */
  ask: { id: string; form: AskFormPayload } | null
  onAskSubmit: (answers: AskAnswers) => void
  onAskCancel: () => void
  /** 模型选择器换过：宿主据此重算 token 圆环 */
  onModelChanged: () => void
  onStop: () => void
  /** 点开输入框里的缩略图看大图 */
  onOpenPreview: (image: PendingImage) => void
  /**
   * 子会话模式：面板正看着一个子代理会话。输入框禁用（子会话只接受导师的调度），
   * 「+」菜单与模型选择器这些导师域的控件一并隐藏；「停止」保留——停的是整轮，
   * 会级联中止正在跑的子代理。
   */
  workMode?: { name: string; running: boolean }
  /** 子代理会话入口（按钮 + 弹出列表），插在模型选择器左侧；没有会话时不渲染 */
  workSlot?: ReactNode
  /** 当前 Agent 的 role / work 策略入口：插在模型选择器右侧，与语音同一排 */
  strategySlot?: ReactNode
  /** 消息列表定位按钮入口：插在「+」菜单右侧 */
  msgNavSlot?: ReactNode
  /** 这枚面板是不是眼前的页签（keepalive 常挂时隐藏面板不登记 chip 落点，见 chipHover 的 effect） */
  active?: boolean
  /**
   * 等待队列（agent 正在跑时发出去的那些，见 learn/agentQueue）：画在输入卡片上方。
   * 队列本身按会话存在宿主里——这里只是画它，以及把两个动作交上去。
   */
  queue: QueuedMessage[]
  /** 撤回队列里的一条 */
  onQueueDrop: (id: string) => void
  /** 立即发送队列里的一条（当前这一轮若还在跑会先被中止） */
  onQueueSendNow: (id: string) => void
  /** 拖拽悬停：高亮输入框，告诉用户「松手就放这里」 */
  dragOver: boolean
  onDragOver: (e: React.DragEvent) => void
  onDragLeave: () => void
  onDrop: (e: React.DragEvent) => void
}

export function Composer(props: ComposerProps) {
  /*
   * 全部拆成局部变量再进 JSX：composer 里有一个挂载回调要交给 textarea 的 ref 属性，
   * 而 react(refs) 规则一旦看见 `composer.xxx` 出现在 ref 位置上，就会把整个 composer
   * 当成 ref（之后每一次 composer.yyy 都报「渲染期访问 ref」）。拆开之后就没这回事。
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
    /** 这枚面板是不是眼前的页签（keepalive 常挂时隐藏面板不登记 chip 落点，见上面的 effect） */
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
  /** 不可交流声部：输入区整体锁死——发送与 Enter 全部拦下（停止键照常） */
  const doSubmit = locked ? () => {} : () => submit()
  /**
   * 输入框里有东西吗（文字或附件）：发送键画不画、能不能点都看它。
   * 附件也算——只有一张图、没有字的那条同样发得出去（见 useComposer 的 submit）。
   */
  const hasDraft = value.trim() !== '' || images.length > 0 || files.length > 0

  /**
   * 输入框自己的 ref：菜单项点完、Esc 收起后把焦点送回编辑区（点菜单项会把焦点带到
   * 按钮上，菜单一卸载焦点就落进 body——下次打字得先点一下输入框）。
   */
  const editorRef = useRef<HTMLDivElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const editorMount = (el: HTMLDivElement | null) => {
    composer.editorMount(el)
    editorRef.current = el
  }

  /**
   * 语音输入的落字器：**一份 Composer 只造一个**。
   * 它记着「这一段文字落在哪个文本节点、从第几个字符开始」；每次渲染换一个新实例，
   * 下一次 update 就找不到旧落点、会把整段重新插一遍（变成重复文字）。
   */
  const voiceTypingRef = useRef<VoiceTyping | null>(null)
  const makeVoiceSink = useCallback((): VoiceTyping | null => {
    const el = editorRef.current
    if (!el) return null
    if (!voiceTypingRef.current) voiceTypingRef.current = beginVoiceTyping(el)
    return voiceTypingRef.current
  }, [])

  /** IME 组合中不做 chip 展开（会打断输入法）；组合结束那一下会再走一遍 onEdit */
  const composingRef = useRef(false)

  /** 任何编辑（打字、粘贴、接受补全、拖进页签）之后同步一次镜像：占位符与发送键都读它 */
  const onEdit = () => {
    const el = editorRef.current
    if (!el) return
    // 打出来/粘进来的完整 #[{…}] 就地变成一枚 chip（程序化改 DOM 不触发 input，不会重入）
    if (!composingRef.current) expandChipTokens(el)
    setValue(serializeEditable(el))
  }

  /** 外部清空（发送、Esc）走 setValue('')：镜像归零，这里跟着把编辑区清掉 */
  useEffect(() => {
    if (value !== '') return
    const el = editorRef.current
    if (el && el.innerHTML !== '') el.innerHTML = ''
  }, [value])

  /**
   * 登记成页签的落点：文档区的页签真正拖出来之后，落在输入卡片上就变成一枚引用
   * （发送时按登记的路径信息展开，见 lib/composerDoc）。子会话模式不登记——那里的输入框只读。
   * 悬停高亮用本地 state：值不变时 setState 自己 bail，指针压着也不会每帧重渲染。
   */
  const [chipHover, setChipHover] = useState(false)
  useEffect(() => {
    // 登记的是整张输入卡片（附件列、工具条都算落点），不是只有正文那一块。
    // keepalive 之后所有页签的面板常挂——**只有可见的那一枚**能登记：
    // 落点是模块级单槽，谁最后登记谁赢，隐藏面板抢走它，chip 就拖不进眼前的输入框了。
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

  /** 粘贴：图片走附件那条路；文本拍平插进来，其中完整的 #[{…}] 直接落成 chip */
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
   * 复制 / 剪切：选区里含 chip 时接管——chip 只被带出显示名的话，引用就断了。
   * 按 serialize 的规矩把 chip 展开成 #[{…}] 再放进剪贴板，粘回输入框（或发出去）
   * 都还是完整的引用。纯文字选区走浏览器默认，不拦。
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

  /** 点输入框里的一枚 chip：打开它引用的文档（chip 是「一个整体」，点它 = 看它） */
  const onEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target
    if (!(target instanceof Element)) return
    const chip = target.closest('[data-moji-doc-chip]')
    if (!chip || !editorRef.current?.contains(chip)) return
    const payload = payloadOfChipAttr(chip.getAttribute('data-chip'))
    if (payload) openChipRef(payload)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      e.stopPropagation()
      editorRef.current?.blur()
      return
    }
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      // contenteditable 的默认 Enter 会插进一个 div 壳，序列化还得另算一层——两键都拦下自己插
      if (e.shiftKey) document.execCommand('insertLineBreak')
      else doSubmit()
    }
  }

  return (
    <>
      {/* 结构化表单（api.ask）：压在输入框上方，提交之前沙箱一直等着 */}
      {ask && (
        <AskFormCard key={ask.id} form={ask.form} onSubmit={onAskSubmit} onCancel={onAskCancel} />
      )}

      {!hasKey && (
        <div className="mb-2 rounded-lg border border-seal/25 bg-seal/5 px-2.5 py-1.5 text-[11.5px] text-seal-deep">
          {t('尚未配置「{0}」的 API Key，请到顶栏设置中填写（也可在那里更换提供商）。', providerLabel)}
        </div>
      )}

      {/*
        输入区与目标创建页保持同一套观感：
        整张卡片 = 加高的输入框 + 底部一条工具条（无分割线）。
        右下角依次是模型选择器与圆形发送键。

        外面这一层 relative 是两块地皮共同的定位参照：上边的等待队列（流内、占位）
        与卡片本身。「+」菜单按 bottom-full 往这一整块的上方长——队列在流内，
        浮层因此不会压在它身上。
      */}
      <div className="relative">
      {/*
        等待队列：agent 正在跑时发出去的消息排在这里，就在输入卡片的上沿之上——
        「我接着要说的话」（输入框）与「我已经说了、还没轮到的话」（队列）挨着放。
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
          附件列在**文字输入区的上方**：横向一条，输入框整体因此向上撑开，
          文字区的位置不因为贴了附件而跳动。横向滚动条隐藏（moji-scroll-x），
          滚轮或触控板横划都能翻。

          图片与文件排在同一条上：对用户来说它们都是「要一起发出去的东西」，
          分成两行只会把输入框顶得更高。区别体现在外观上——图是缩略图，文件是名字。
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
              title={t('移除全部附件')}
              className="shrink-0 rounded-md px-1.5 py-1 text-[10.5px] text-ink-faint transition hover:bg-line/60 hover:text-ink"
            >
              {t('清空')}
            </button>
          </div>
        )}

        {/*
          输入框是一块 contenteditable：页签拖进来要落成一枚**元素**（可整体删、不可拆开
          编辑），textarea 装不下第二形态。它是非受控的——真正的正文住在 DOM 里，
          composer.value 只是每次编辑后同步过来的「序列化镜像」（占位符与发送键读它；
          发送时页签已经展开成路径信息，见 lib/composerDoc 的 serializeEditable）。
        */}
        <div className="relative">
          {/* 删空之后 Chromium 会留一根 <br> 当光标锚，所以占位按 trim 判，不能按「空串」判 */}
          {value.trim() === '' && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-2.5 max-w-full truncate text-[13px] leading-relaxed text-ink-faint"
            >
              {workMode
                ? t('工作层只接受所属 role 的派单——回到 role 对话给它派任务。')
                : running
                  ? // 正在跑：说清「现在发出去会发生什么」——排队，不是等用户自己按住
                    t('导师正在回答…这条发出去会排进等待队列，等它答完自动发送')
                  : locked
                    ? t('工作会话：由工作流与 role 派单驱动，不直接对话')
                    : t('向超级导师提问…（可拖入文件、页签、图片）')}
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
            className={
              'block max-h-56 min-h-[42px] w-full overflow-y-auto rounded-t-2xl bg-transparent px-3.5 pt-2.5 pb-2 text-[13px] leading-relaxed text-ink outline-none ' +
              (workMode ? 'cursor-not-allowed opacity-55' : '')
            }
          />
        </div>

        <div className="flex items-center gap-2 rounded-b-2xl px-2.5 py-2">
          {/*
            左下角那颗「+」：点开在输入框**上方**弹出一块与它等宽的菜单。
            菜单是绝对定位的（不占位），因此它弹出时输入框不会跳动。

            它**必须画在这一行里**（PlusMenu 渲染的是「面板 + 按钮」两件事，按钮在流内）：
            面板靠上面那层 relative 定位，按钮则是这一行 flex 的第一个孩子——放到卡片外面去，
            按钮就会掉到卡片上方（2026-09 拆 panel/ 时就是这么错位的）。
            子会话模式下不画：那些动作都是导师域的。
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
              <span className="shrink-0">· {t('子会话只读')}</span>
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
              发送键那两个分支的规矩：

              - **空闲**：一颗实心键（主行动就是这个）；
              - **正在跑**：停键照旧，但输入框里**有东西**时再多一颗「排队发送」键——
                用户在导师回答时写的字照样发得出去，它不是被拦下的，是排到下一轮
                （见 learn/agentQueue）。输入框空着就不画它：空按一下什么都不会发生。

              排队发送键**刻意长得不一样**（描边 + 虚边 + seal 淡底，与实心那颗和旁边
              那颗中性的停键都不同）：它发出去的结果不是「立刻开始」，而是「排进队列」，
              同一颗实心按钮会让人以为点下去导师马上就听。停键排在它右边——
              最靠角的那颗是「停下来」，这是这颗面板里最需要闭着眼也点得准的动作。
            */}
            {running && !workMode && hasDraft && !locked && (
              <button
                type="button"
                title={t('排进等待队列（当前回答结束后自动发送）')}
                onClick={doSubmit}
                className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg border border-dashed border-seal/60 bg-seal/5 text-seal-deep shadow-none transition hover:border-seal hover:bg-seal/15 disabled:pointer-events-none disabled:opacity-35"
              >
                <ArrowUp size={15} />
              </button>
            )}
            {running ? (
              <button
                type="button"
                title={t('停止')}
                onClick={onStop}
                className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-paper text-ink-soft shadow-sm transition hover:border-seal/50 hover:text-seal"
              >
                <Square size={13} />
              </button>
            ) : !locked ? (
              <button
                type="button"
                title={t('发送（Enter）')}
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
