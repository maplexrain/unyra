/*
 * PPTX 的真正渲染层：只在打开 .pptx 时懒加载。
 *
 * pptx-preview 自己会解 OOXML 包、把每页幻灯片铺成绝对定位的 HTML；
 * 这里只负责把容器尺寸交给它，并在换文件/卸载时销毁它注册的 ECharts 实例，
 * 不让后台页签留下图表计时器。
 */
import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { init as initPptxPreview } from 'pptx-preview'
import { t } from '../../../i18n'
import './pptx-theme.css'

export default function PptxRuntime({
  bytes,
  title,
}: {
  bytes: Uint8Array
  title: string
}) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const previewerRef = useRef<ReturnType<typeof initPptxPreview> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    setLoading(true)
    setError(null)

    /*
     * 演示文稿固定 16:9 的话宽高取容器；4:3 的文稿让 pptx-preview 自己在
     * viewPort 里等比留白（它按 slide 尺寸缩放，不会拉伸文字）。
     */
    const width = Math.min(1180, Math.max(420, host.clientWidth - 32))
    const height = Math.round(width * (9 / 16))
    host.innerHTML = ''
    const previewer = initPptxPreview(host, { width, height, mode: 'slide' })
    previewerRef.current = previewer

    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer
    void previewer
      .preview(buffer)
      .then(() => {
        if (!disposed) setLoading(false)
      })
      .catch((err: unknown) => {
        if (disposed) return
        setError(err instanceof Error ? err.message : t('这份 PPTX 解析失败'))
        setLoading(false)
      })

    return () => {
      disposed = true
      previewer.destroy()
      if (previewerRef.current === previewer) previewerRef.current = null
      host.innerHTML = ''
    }
  }, [bytes])

  return (
    <div className="unyra-pptx relative flex min-h-0 flex-1 flex-col" aria-label={title}>
      <div ref={hostRef} className="unyra-pptx__stage min-h-0 flex-1 overflow-auto" />
      {loading && (
        <div className="unyra-pptx__status" role="status">
          <Loader2 size={15} className="animate-spin" />
          {t('正在排版「{0}」…', title)}
        </div>
      )}
      {error && (
        <div className="unyra-pptx__status unyra-pptx__status--error" role="alert">
          {error}
        </div>
      )}
    </div>
  )
}
