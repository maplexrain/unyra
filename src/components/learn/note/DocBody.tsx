/**
 * 这个文件负责什么：正文那一块——滚动容器、正文本身（MarkdownView 渲染出来的 HTML）、
 * 正文还没来 / 笔记还空着时的两种占位。
 *
 * 它不碰任何状态：字号系数、正文 HTML、注解都从上层传进来（见 NodeNote）。
 * 选词菜单是浮在正文上的，但定位与开合都不在这里——它以 overlay 挂在正文区的
 * **遮罩层外面**：它是 fixed + 视口坐标，位置不受 DOM 层级影响；留在里面反而会被
 * 两端渐隐的 mask 一起淡掉（它常常正好贴着正文上沿出现）。
 */
import { memo, useMemo, type ReactNode, type RefObject } from 'react'
import { BookOpen, PenLine, Sparkles } from 'lucide-react'
import MarkdownView from '../../MarkdownView'
import { TyporaLiveEditor } from './TyporaLiveEditor'
import { LearnConceptIndex } from './LearnConceptIndex'
import WaveBars from '../../WaveBars'
import type { Annotation, DocKind, DocNotepadItem } from '../../../learn/types'
import { annotationAnchorKey, annotationAnchorOf, annotationDomKey } from '../../../learn/annotationModel'
import { DocNotepadLayer, type NotepadPatch } from './DocNotepad'
import type { AnnotationActions } from '../../../lib/annotation'
import { serializeStyle } from '../../../lib/annotationStyle'
import type { LocalImageResolver } from '../../../lib/docImages'
import { copySelectionAsMarkdown } from '../../../lib/copySource'
import { fadeMask, useScrollEdges } from '../../../lib/scrollFade'
import { learnLinksInMarkdown } from '../../../lib/nodeLink'
import ZenResizeHandles from '../workspace/ZenResizeHandles'
import { t } from '../../../i18n'

interface Props {
  /** 正文滚动容器：滚动位置的恢复与上报、标题定位都指着它 */
  scrollRef: RefObject<HTMLDivElement | null>
  /** 正文根节点：选词、注解、引文高亮都在它上面量 */
  bodyRef: RefObject<HTMLDivElement | null>
  /** 这份文档还在等 Agent 写：为空时显示等待动画，不给用户一片空白 */
  pending: boolean
  /** 当前 Agent 是否正在运行 */
  agentRunning?: boolean
  /** 触发生成教学文档 */
  onGenerateDoc?: () => void
  /** 手动写教学文档（进入源码编辑并填充初始标题） */
  onManualWrite?: () => void
  /** 正在看的是哪一类文档：空的笔记与空的正文要说的不是一回事 */
  kind: DocKind
  /** 这一片正文此刻是否在眼前；隐藏页签不急着把教学文档全部挂进 DOM */
  active?: boolean
  nodeId?: string
  content: string
  /** renderNote 产出的 HTML */
  html: string
  /** 「了解」/「注解」：渲染后在 DOM 上把术语包成虚线样式 */
  annotations: Annotation[]
  /** 当前目标内已存在节点的归一化 key 集合 */
  knownConceptKeys?: Set<string>
  /** 注解浮层里「修改/删除」的回调 */
  annotationActions: AnnotationActions
  /** 就地图片解析器（见 lib/docImages）：文档目录旁的相对路径图片据此显示；上层按文档注入 */
  resolveLocalImage?: LocalImageResolver
  /** 浮在正文这一层上的东西（选词菜单）：位置与开合由上层管，这里只负责插回原位 */
  overlay?: ReactNode
  /** 点击正文下方的概念索引：沿用正文 learn 链接的跳转/创建入口 */
  onLearnConcept?: (term: string, hint?: string, at?: string) => void
  onEditContent?: (next: string) => void
  notepads?: DocNotepadItem[]
  onUpdateNotepad?: (id: string, content: string) => void
  onDeleteNotepad?: (id: string) => void
  onMoveNotepad?: (id: string, targetBlockIndex: number) => void
  /** 形态 / 浮动侧 / 宽度三件套的补丁（见 note/DocNotepad 的 NotepadPatch） */
  onPatchNotepad?: (id: string, patch: NotepadPatch) => void
}

function sameConceptKeys(a?: Set<string>, b?: Set<string>): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.size !== b.size) return false
  for (const k of a) {
    if (!b.has(k)) return false
  }
  return true
}

function sameAnnotations(a?: Annotation[], b?: Annotation[]): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (
      annotationDomKey(x) !== annotationDomKey(y) ||
      annotationAnchorKey(annotationAnchorOf(x)) !== annotationAnchorKey(annotationAnchorOf(y)) ||
      x.term !== y.term ||
      x.body !== y.body ||
      x.kind !== y.kind ||
      serializeStyle(x.style) !== serializeStyle(y.style) ||
      (x.thread?.length ?? 0) !== (y.thread?.length ?? 0)
    ) {
      return false
    }
  }
  return true
}

function areDocBodyPropsEqual(prev: Props, next: Props): boolean {
  if (prev.html !== next.html) return false
  if (prev.content !== next.content) return false
  if (prev.pending !== next.pending) return false
  if (prev.agentRunning !== next.agentRunning) return false
  if (prev.onGenerateDoc !== next.onGenerateDoc) return false
  if (prev.onManualWrite !== next.onManualWrite) return false
  if (prev.kind !== next.kind) return false
  if (prev.active !== next.active) return false
  if (prev.nodeId !== next.nodeId) return false
  if (prev.overlay !== next.overlay) return false
  if (prev.onLearnConcept !== next.onLearnConcept) return false
  if (prev.resolveLocalImage !== next.resolveLocalImage) return false
  if (prev.scrollRef !== next.scrollRef || prev.bodyRef !== next.bodyRef) return false
  if (!sameAnnotations(prev.annotations, next.annotations)) return false
  if (!sameConceptKeys(prev.knownConceptKeys, next.knownConceptKeys)) return false
  if (prev.notepads !== next.notepads) return false
  return true
}

export const DocBody = memo(function DocBody({
  scrollRef,
  bodyRef,
  pending,
  agentRunning,
  onGenerateDoc,
  onManualWrite,
  kind,
  active = true,
  nodeId,
  content,
  html,
  annotations,
  knownConceptKeys,
  annotationActions,
  resolveLocalImage,
  overlay,
  onLearnConcept,
  onEditContent,
  notepads,
  onUpdateNotepad,
  onDeleteNotepad,
  onMoveNotepad,
  onPatchNotepad,
}: Props) {
  /* 两端渐隐：滚到头就摘掉那一端（判据与代价见 lib/scrollFade） */
  const scrollEdges = useScrollEdges(scrollRef)
  const mask = fadeMask(scrollEdges)
  const learnEntries = useMemo(
    () => (onLearnConcept ? learnLinksInMarkdown(content) : []),
    [content, onLearnConcept],
  )

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/*
        两端渐隐的 mask 挂在这一层，不是滚动容器本身：两者落在同一层时，滚动合成层
        与遮罩层套在一起，边缘有抖出一像素缝的先例；分开挂就没有这层顾虑。

        不画色块（旧做法），因为正文背后可能是壁纸：mask 只动 alpha，
        滚出去的内容淡进「本来就在它背后的那一层」，与底色无关。
      */}
      <div className="flex min-h-0 flex-1 flex-col" style={{ maskImage: mask, WebkitMaskImage: mask }}>
        <div ref={scrollRef} className="doc-reader-scroll min-h-0 flex-1 overflow-y-auto overflow-x-auto">
          {/* 左侧留白给得多一点：标题定位栏就在旁边，正文（以及跳转高亮的底色）不贴过去 */}
          {/* 底部留白：正文末尾与概念索引都要离开视口底边，滚到底时不至于被窗口边缘切掉 */}
          <div className="doc-measure doc-reader relative flex min-h-full flex-col pt-2.5 pb-20 pl-[32px] pr-[22px]">
            <ZenResizeHandles />
            {/* 教学文档尚未生成或正在生成时的美观静态占位 */}
            {kind === 'teaching' && !content.trim() && (
              <EmptyTeachingDoc
                pending={pending || agentRunning}
                onGenerate={onGenerateDoc}
                onManualWrite={onManualWrite}
              />
            )}

            {/* 空的笔记：说清它可以怎么被填上，而不是留一片白 */}
            {!pending && kind === 'note' && !content.trim() && <EmptyNote />}

            {/* --doc-scale 是正文唯一的字号系数，index.css 里所有排版都按它等比缩放 */}
            {/*
              复制走源文：在预览里选中一段，进剪贴板的应当是它在 Markdown 里的原文
              （公式的渲染产物、注解标记、视觉换行都不该跟着走，见 lib/copySource）；
              映射不出来时它自己放行，默认复制照旧。
            */}
            <div
              ref={bodyRef}
              className="note-preview moji-node-note"
              onCopy={(e) => copySelectionAsMarkdown(e, bodyRef.current, content)}
            >
              {kind === 'note' ? (
                <TyporaLiveEditor
                  content={content}
                  onChange={onEditContent}
                  readOnly={!onEditContent}
                />
              ) : (<>
                <MarkdownView
                  html={html}
                  nodeId={nodeId}
                  annotations={annotations}
                  annotationSource={content}
                  knownConceptKeys={knownConceptKeys}
                  annotationActions={annotationActions}
                  active={active}
                  progressive
                  resolveLocalImage={resolveLocalImage}
                />
                {notepads && notepads.length > 0 && onUpdateNotepad && onDeleteNotepad && onMoveNotepad && onPatchNotepad && (
                  <DocNotepadLayer
                    containerRef={bodyRef}
                    notepads={notepads}
                    onUpdateNotepad={onUpdateNotepad}
                    onDeleteNotepad={onDeleteNotepad}
                    onMoveNotepad={onMoveNotepad}
                    onPatchNotepad={onPatchNotepad}
                  />
                )}
              </>)}
            </div>

            {/* 正文下方的概念索引：链接散在长文里时按出现顺序汇总，点击仍走 learn 入口 */}
            {onLearnConcept && learnEntries.length > 0 && (
              <LearnConceptIndex
                entries={learnEntries}
                knownConceptKeys={knownConceptKeys}
                onOpen={(entry) => onLearnConcept(entry.term, entry.hint || undefined, entry.at || undefined)}
              />
            )}
          </div>
        </div>
      </div>

      {/* 选词菜单：挂在遮罩层外面（理由见文件头），fixed + 视口坐标，位置不受这里影响 */}
      {overlay}
    </div>
  )
}, areDocBodyPropsEqual)

/**
 * 空的笔记文档。
 *
 * 笔记不像教学文档那样「总会有人写」：它多数时候是空的。空着的时候要说清这一份是干什么的、
 * 怎么才会被填上——否则用户点过来只看到一片白，会以为是加载失败。
 */
function EmptyNote() {
  return (
    <div className="moji-in-soft mb-6 rounded-none border border-dashed border-line-strong/70 bg-paper/40 px-4 py-3.5">
      <div className="text-[13px] font-medium text-ink">{t('这里还没有笔记')}</div>
      <p className="mt-1 text-[11.5px] leading-relaxed text-ink-faint">
        {t('在右侧对话里说一句「把刚才讲的要点整理进我的笔记」，导师就会写到这里； 选中正文里的词条写「注解」，那条批注会跟着正文显示，不会进这份文档。')}
      </p>
    </div>
  )
}

interface EmptyTeachingDocProps {
  pending?: boolean
  onGenerate?: () => void
  onManualWrite?: () => void
}

/**
 * 空的教学文档占位：
 * 采用结构化排版占位与操作引导。
 * 支持由 Agent 根据大纲自动规划生成，亦支持用户手动撰写。
 */
function EmptyTeachingDoc({ pending, onGenerate, onManualWrite }: EmptyTeachingDocProps) {
  if (pending) {
    return (
      <div className="moji-in-soft mb-8 flex min-h-0 flex-1 flex-col items-center justify-center py-12 px-6 text-center select-none">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-seal/10 text-seal">
          <BookOpen size={28} className="stroke-[1.75]" />
        </div>
        <div className="flex items-center gap-2 text-[15px] font-semibold text-ink-strong">
          <WaveBars className="text-seal" />
          <span>{t('超级导师正在编写教学文档…')}</span>
        </div>
        <p className="mt-2 max-w-md text-[12.5px] leading-relaxed text-ink-faint">
          {t('正在结合知识脉络与权威资料为当前节点编写系统化讲义；等待期间可在右侧对话中继续提问。')}
        </p>
        {/* 美观的静态结构占位元素（无骨架闪烁动画） */}
        <div
          className="mt-8 flex w-full max-w-md flex-col gap-3 rounded-xl border border-dashed border-line-strong/30 bg-paper/40 p-5 text-left"
          aria-hidden="true"
        >
          <div className="h-4 w-1/3 rounded bg-line-strong/20" />
          <div className="h-3 w-5/6 rounded bg-line-strong/10" />
          <div className="h-3 w-4/6 rounded bg-line-strong/10" />
          <div className="mt-2 flex flex-col gap-2 rounded-lg border border-line-strong/20 bg-card/50 p-3.5">
            <div className="h-3.5 w-1/4 rounded bg-seal/20" />
            <div className="h-2.5 w-full rounded bg-line-strong/10" />
            <div className="h-2.5 w-4/5 rounded bg-line-strong/10" />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="moji-in-soft mb-8 flex min-h-0 flex-1 flex-col items-center justify-center py-12 px-6 text-center select-none">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-seal/10 text-seal">
        <BookOpen size={28} className="stroke-[1.75]" />
      </div>
      <div className="text-[16px] font-semibold text-ink-strong">
        {t('这份教学文档还是空的')}
      </div>
      <p className="mt-2 max-w-md text-[12.5px] leading-relaxed text-ink-faint">
        {t('当前知识节点暂无教学内容。你可以让超级导师根据知识树脉络与权威资料自动撰写，也可以自由手动编写。')}
      </p>

      {/* 操作按钮选项组：生成教学文档 / 手动写教学文档 */}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        {onGenerate && (
          <button
            type="button"
            onClick={onGenerate}
            className="flex items-center gap-2 rounded-xl bg-seal px-4 py-2 text-[13px] font-medium text-white shadow-xs transition hover:bg-seal-deep cursor-pointer active:scale-[0.98]"
          >
            <Sparkles size={15} />
            <span>{t('生成教学文档')}</span>
          </button>
        )}
        {onManualWrite && (
          <button
            type="button"
            onClick={onManualWrite}
            className="flex items-center gap-2 rounded-xl border border-line-strong/60 bg-paper px-4 py-2 text-[13px] font-medium text-ink shadow-xs transition hover:bg-line/40 hover:border-line-strong cursor-pointer active:scale-[0.98]"
          >
            <PenLine size={15} />
            <span>{t('手动写教学文档')}</span>
          </button>
        )}
      </div>

      {/* 美观的静态结构排版占位元素 */}
      <div
        className="mt-8 flex w-full max-w-md flex-col gap-3 rounded-xl border border-dashed border-line-strong/30 bg-paper/40 p-5 text-left"
        aria-hidden="true"
      >
        <div className="flex items-center gap-2">
          <div className="h-4 w-1/3 rounded bg-line-strong/25" />
          <div className="h-3.5 w-12 rounded bg-seal/15" />
        </div>
        <div className="h-3 w-5/6 rounded bg-line-strong/15" />
        <div className="h-3 w-4/6 rounded bg-line-strong/10" />
        <div className="mt-2 flex flex-col gap-2 rounded-lg border border-line-strong/20 bg-card/60 p-3.5">
          <div className="flex items-center justify-between">
            <div className="h-3.5 w-1/4 rounded bg-seal/20" />
            <div className="h-2.5 w-10 rounded bg-line-strong/20" />
          </div>
          <div className="h-2.5 w-full rounded bg-line-strong/10" />
          <div className="h-2.5 w-4/5 rounded bg-line-strong/10" />
        </div>
      </div>
    </div>
  )
}
