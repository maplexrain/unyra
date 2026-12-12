/**
 * 结构画布的卡片内容行与滚轮隔离容器：
 * - WheelStop：滚轮不冒泡到画布相机的隔离容器（项目卡目录树、浮层菜单共用）；
 * - VideoCardRow：视频卡的第二行（视频唯一标识输入框 / 固化后的标题行）；
 * - FileCardRow：文件卡的第二行（响应式地址输入框 + 本地文件上传按钮）。
 * 供 CanvasCards 与 CanvasMenu 复用；与卡片的头部/目标项渲染（CanvasCards）分离。
 */

import { memo, useEffect, useRef, useState } from 'react'
import type { CSSProperties, HTMLAttributes } from 'react'
import { Copy, FolderOpen, Lock } from 'lucide-react'
import type { FileNodeKind, LearnStore } from '../../../learn/types'
import { getNodeOfKind } from '../../../learn/v4/selectors'
import { uploadGoalFileWithHash } from '../../../learn/v4/fileOps'
import { canonicalFileUrl, fileNameFromPath, resolveFileUrlRef } from '../../../learn/pathAliases'
import { userAbsPath } from '../../../lib/storage'
import { native } from '../../../lib/native'
import { FileTypeIcon } from '../FileTypeIcon'
import { t } from '../../../i18n'
import type { ChannelResult } from './canvasTypes'
import type { CardView } from './structureView'

/**
 * 滚轮隔离容器：内容自己滚动，滚轮事件**不冒泡**到画布（画布的滚轮是容器上的
 * 原生冒泡监听，React 合成事件的 stopPropagation 拦不住它——React 17+ 把委托
 * 挂在更外层的 root 上，事件先到画布容器）。项目卡的目录树与浮层菜单都用它。
 */
export function WheelStop({ className, style, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const stop = (e: WheelEvent) => e.stopPropagation()
    el.addEventListener('wheel', stop)
    return () => el.removeEventListener('wheel', stop)
  }, [])
  return (
    <div ref={ref} className={className} style={style} {...rest}>
      {children}
    </div>
  )
}

/**
 * 节点宇宙中的文件节点内容行：两行结构中的第二行。
 * 一个响应式地址输入框（自动判断 local/web，无需提交按钮），内部右侧带选择本地文件按钮。
 * 上传先走 goals/{goalId}/files/ 并计算 SHA-256 去重注册，若 title 未手动命名则自动填充文件名。
 */

export const VideoCardRow = memo(function VideoCardRow({
  card,
  store,
  goalId: _goalId,
  onUpdateVideoNode,
}: {
  card: CardView
  store: LearnStore
  goalId: string
  onUpdateVideoNode?: (nodeUuid: string, patch: { input?: string; title?: string; titleCustomized?: boolean }) => ChannelResult
}) {
  const vNode = getNodeOfKind(store, card.uuid, 'video')
  const isConfirmed = !!vNode?.data.confirmed
  const [val, setVal] = useState(vNode?.data.input ?? '')
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    setVal(vNode?.data.input ?? '')
  }, [vNode?.data.input])

  const commitInput = (next: string) => {
    if (isConfirmed) return
    onUpdateVideoNode?.(card.uuid, { input: next.trim() })
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isConfirmed) return
    const next = e.target.value
    setVal(next)
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      commitInput(next)
    }, 280)
  }

  const handleBlur = () => {
    if (isConfirmed) return
    if (timerRef.current) clearTimeout(timerRef.current)
    commitInput(val)
  }

  if (isConfirmed) {
    return (
      <div className="flex items-center justify-between gap-1.5 px-3 pb-2 select-none">
        <span
          title={card.subtitle || val}
          className="min-w-0 flex-1 truncate text-[11px] text-pink-600/80 dark:text-pink-300/80"
        >
          {card.subtitle || val}
        </span>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-1.5 px-3 pb-2 select-none">
      <div className="relative flex flex-1 items-center min-w-0">
        <input
          type="text"
          value={val}
          onChange={handleChange}
          onBlur={handleBlur}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          placeholder={t('输入视频链接或BV号...')}
          title={val || t('输入视频链接或BV号...')}
          className="w-full rounded border px-2 py-1 text-[11px] outline-none transition border-line/70 bg-card text-ink placeholder:text-ink-faint focus:border-pink-500/50 focus:ring-1 focus:ring-pink-500/20"
        />
      </div>
    </div>
  )
})

type PathCheck = 'unknown' | 'checking' | 'valid' | 'invalid'

/** 文件节点相对路径 → 动态算出的磁盘绝对路径；网页 / 绝对路径 / 解析不了的情况返回 null */
export function absoluteLocalPathOf(url: string, goalId: string, nodeId: string): string | null {
  const ref = resolveFileUrlRef(url, { goalId, nodeId })
  if (!ref || ref.kind === 'absolute') return null
  return userAbsPath(ref.path)
}

/**
 * 文件卡**下方**那行绝对路径。挂在卡片外面（与批注同一种画法）：
 * 不撑高卡片，自动排列、点选和连线锚点都不受影响。
 */
export function FilePathBar({
  path,
  style,
  dimmed,
  onToast,
}: {
  path: string
  style: CSSProperties
  dimmed?: boolean
  onToast?: (msg: string) => void
}) {
  const copy = (e: React.MouseEvent) => {
    e.stopPropagation()
    void navigator.clipboard
      .writeText(path)
      .then(() => onToast?.(t('已复制绝对路径')))
      .catch(() => onToast?.(t('复制失败：剪贴板不可用')))
  }
  return (
    <div
      className={`topo-file-path absolute ${dimmed ? 'is-dimmed' : ''}`}
      style={style}
      title={path}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <span className="min-w-0 flex-1 truncate">{path}</span>
      <button
        type="button"
        onClick={copy}
        onPointerDown={(e) => e.stopPropagation()}
        title={t('复制绝对路径')}
        aria-label={t('复制绝对路径')}
        className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded text-ink-faint transition hover:bg-line/70 hover:text-seal"
      >
        <Copy size={10} />
      </button>
    </div>
  )
}

export const FileCardRow = memo(function FileCardRow({
  card,
  store,
  goalId,
  onBindFile,
  onToast,
}: {
  card: CardView
  store: LearnStore
  goalId: string
  onBindFile?: (
    nodeUuid: string,
    patch: { fileKind?: FileNodeKind; url?: string; title?: string; titleCustomized?: boolean; pathBound?: boolean; manualPath?: boolean },
  ) => unknown
  onToast?: (msg: string) => void
}) {
  const fileEntity = getNodeOfKind(store, card.uuid, 'file')
  const storedUrl = canonicalFileUrl(fileEntity?.data.url ?? '')
  const [urlVal, setUrlVal] = useState(storedUrl)
  const timerRef = useRef<number | null>(null)
  const [pathCheck, setPathCheck] = useState<PathCheck>('unknown')

  useEffect(() => {
    setUrlVal(storedUrl)
  }, [storedUrl])

  const isWeb =
    fileEntity?.data.fileKind === 'web' ||
    /^(https?:\/\/|\/\/)/i.test(urlVal.trim()) ||
    urlVal.includes('://')
  const manualPath = fileEntity?.data.manualPath === true
  // 旧数据没有 pathBound：有 url 就按已绑定处理（兼容），新手动卡显式 false
  const bound = fileEntity?.data.pathBound === true || (fileEntity?.data.pathBound === undefined && !!storedUrl && !manualPath)

  /* 路径存活校验：绑定态只在失效时露输入框；手动卡始终显示校验结果 */
  useEffect(() => {
    if (isWeb || !storedUrl) {
      setPathCheck(isWeb && storedUrl ? 'valid' : 'unknown')
      return
    }
    const ref = resolveFileUrlRef(storedUrl, { goalId, nodeId: card.uuid })
    if (!ref) {
      setPathCheck('invalid')
      return
    }
    const abs = ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path)
    if (!abs) {
      // 数据根还没就绪：不知道是否失效，先别把输入框弹出来
      setPathCheck('unknown')
      return
    }
    let dead = false
    setPathCheck('checking')
    void native()
      .files.stat(abs)
      .then((r) => {
        if (dead) return
        setPathCheck(r.ok && r.exists !== false ? 'valid' : r.ok ? 'invalid' : 'unknown')
      })
      .catch(() => {
        if (!dead) setPathCheck('unknown')
      })
    return () => {
      dead = true
    }
  }, [storedUrl, isWeb, goalId, card.uuid])

  const commitUrl = (val: string) => {
    const raw = val.trim()
    const isWebInput = /^(https?:\/\/|\/\/)/i.test(raw) || raw.includes('://')
    const inferredKind: FileNodeKind = isWebInput ? 'web' : 'local'
    const nextUrl = isWebInput ? raw : canonicalFileUrl(raw)
    let nextTitle = fileEntity?.title ?? card.title

    // 若未手动命名，自动从 URL 推导并填充 title
    if (!fileEntity?.data.titleCustomized) {
      if (inferredKind === 'local') {
        const clean = fileNameFromPath(nextUrl)
        if (clean) nextTitle = clean
      } else if (raw) {
        try {
          const u = new URL(raw.startsWith('//') ? `https:${raw}` : raw.includes('://') ? raw : `https://${raw}`)
          nextTitle = u.hostname || raw
        } catch {
          nextTitle = raw
        }
      }
    }

    onBindFile?.(card.uuid, {
      fileKind: inferredKind,
      url: nextUrl,
      ...(nextTitle !== fileEntity?.title ? { title: nextTitle } : {}),
    })
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value
    setUrlVal(next)
    const isWebInput = /^(https?:\/\/|\/\/)/i.test(next.trim()) || next.trim().includes('://')
    const inferredKind: FileNodeKind = isWebInput ? 'web' : 'local'
    // 若类型发生切换，立即提交一次以刷新卡片头部的「文件」/「网页」标识
    if (inferredKind !== (fileEntity?.data.fileKind ?? 'local')) {
      if (timerRef.current) clearTimeout(timerRef.current)
      commitUrl(next)
      return
    }
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      commitUrl(next)
    }, 280)
  }

  const handleBlur = () => {
    if (timerRef.current) clearTimeout(timerRef.current)
    commitUrl(urlVal)
  }

  const handlePickLocalFile = (e: React.MouseEvent) => {
    e.stopPropagation()
    const input = document.createElement('input')
    input.type = 'file'
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) return
      try {
        const buffer = await file.arrayBuffer()
        const res = await uploadGoalFileWithHash(store, goalId, {
          name: file.name,
          data: buffer,
          mimeType: file.type,
        })
        if ('error' in res) {
          onToast?.(res.error)
          return
        }
        setUrlVal(res.url)
        const nextTitle = fileEntity?.data.titleCustomized ? fileEntity.title : file.name
        onBindFile?.(card.uuid, {
          fileKind: 'local',
          url: res.url,
          title: nextTitle,
        })
        if (res.isDuplicate) {
          onToast?.(t('检测到相同文件已存在，已自动复用去重'))
        }
      } catch (err) {
        console.error('上传文件失败', err)
        onToast?.(t('文件上传失败'))
      }
    }
    input.click()
  }

  const handleReveal = (e: React.MouseEvent) => {
    e.stopPropagation()
    const ref = resolveFileUrlRef(storedUrl, { goalId, nodeId: card.uuid })
    const abs = ref?.kind === 'absolute' ? ref.path : ref ? userAbsPath(ref.path) : null
    if (!abs) {
      onToast?.(t('文件路径还没准备好，暂时无法打开所在文件夹'))
      return
    }
    void native()
      .local.reveal(abs)
      .then((r) => {
        if (!r.ok) onToast?.(r.error || t('无法打开文件所在位置'))
      })
      .catch(() => onToast?.(t('无法打开文件所在位置')))
  }

  const isBoundView = (!manualPath && bound) || (manualPath && bound)
  const showInput = !isBoundView || !storedUrl || pathCheck === 'invalid'
  const iconName = showInput ? fileNameFromPath(urlVal || 'file') : fileNameFromPath(storedUrl)
  const validUnbound = pathCheck === 'valid' && !isBoundView
  const canReveal = !showInput && !isWeb && !!fileEntity && !!storedUrl

  if (!showInput) {
    return (
      <div className="px-3 pb-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <FileTypeIcon name={iconName} size={14} />
          <span title={storedUrl} className="min-w-0 flex-1 truncate text-[11px] text-ink-soft">
            {storedUrl}
          </span>
          {canReveal && (
            <button
              type="button"
              onClick={handleReveal}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('在系统资源管理器中打开')}
              aria-label={t('在系统资源管理器中打开')}
              className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-ink-faint transition hover:bg-line/70 hover:text-seal"
            >
              <FolderOpen size={11} />
            </button>
          )}
          <Lock
            size={10}
            className="shrink-0 text-ink-faint/50"
            aria-label={t('路径已绑定：只有路径失效时才允许修改')}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="px-2.5 pb-2">
      <div className="relative flex items-center">
        <span className="pointer-events-none absolute left-2 top-1/2 z-10 -translate-y-1/2 opacity-80">
          <FileTypeIcon name={iconName} size={12} />
        </span>
        <input
          type="text"
          value={urlVal}
          onChange={handleChange}
          onBlur={handleBlur}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleBlur()
          }}
          placeholder={t('输入 @files/… 或 @workspace/… 路径，或网址…')}
          title={
            pathCheck === 'invalid'
              ? t('这个路径上的文件已经不在了：重新选择或修改路径后再点标题打开')
              : validUnbound
                ? t('路径有效；点节点标题打开一次即可完成绑定')
                : urlVal || t('输入 @files/… / @workspace/… 路径，或 http(s) 网址…')
          }
          className={`w-full rounded-md border py-1 pl-7 pr-7 text-[11px] text-ink placeholder:text-ink-faint/45 transition focus:bg-card focus:outline-hidden ${
            pathCheck === 'invalid'
              ? 'border-seal/60 bg-seal/5 focus:border-seal/70 focus:ring-1 focus:ring-seal/25'
              : validUnbound
                ? 'border-emerald-500/45 bg-emerald-500/5 focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/20'
                : isWeb
                  ? 'border-line/60 bg-line/25 focus:border-seal/50 focus:ring-1 focus:ring-indigo-500/30'
                  : 'border-line/60 bg-line/25 focus:border-seal/50 focus:ring-1 focus:ring-blue-500/30'
          }`}
        />
        <button
          type="button"
          onClick={handlePickLocalFile}
          onPointerDown={(e) => e.stopPropagation()}
          title={t('选择本地文件并复制到 @files/')}
          className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-ink-faint transition hover:bg-line/70 hover:text-seal cursor-pointer"
        >
          <FolderOpen size={12} />
        </button>
      </div>
    </div>
  )
})
