/**
 * 网页页签的**缓存兜底视图**：页面打不开（断网、站点下线、要登录、资源过期）时，
 * 显示节点数据里那份上次成功抓取的正文，而不是一屏「无法打开这个地址」。
 *
 * 为什么它属于节点而不是浏览器：缓存存在 FileData.cachedContent 里（见 learn/v4/model），
 * 跟着节点数据一起落盘、一起进分享包——所以拓扑图给到别人，对方也能看到这张卡讲的是什么。
 *
 * 版式按「读字」来：一条窄顶栏说清「这是缓存、什么时候抓的、为什么没打开」，
 * 下面是居中、限宽、可滚动的正文；顶栏不滚，滚到哪儿都知道自己在看缓存。
 */
import { RefreshCw } from 'lucide-react'
import { t } from '../../../i18n'

/** 抓取时刻的短标签：同一年只写月日，跨年才带年份 */
function cachedAtLabel(at?: number): string {
  if (!at) return t('抓取时间未知')
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return t('抓取时间未知')
  const pad = (n: number) => String(n).padStart(2, '0')
  const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  return d.getFullYear() === new Date().getFullYear()
    ? t('抓取于 {0}', md)
    : t('抓取于 {0}', `${d.getFullYear()}-${md}`)
}

export default function CachedSnapshotView({
  content,
  cachedAt,
  url,
  error,
  onRetry,
}: {
  /** 节点上存着的那段正文（纯文本） */
  content: string
  /** 抓取时刻 */
  cachedAt?: number
  /** 这一页的地址（顶栏 tooltip 里给出，方便核对缓存是哪一页的） */
  url?: string
  /** 这次加载失败的原因 */
  error: string
  onRetry: () => void
}) {
  return (
    <div className="absolute inset-0 flex flex-col bg-card">
      <div className="flex shrink-0 items-center gap-2.5 border-b border-line px-4 py-2">
        <span className="shrink-0 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-amber-700 dark:text-amber-400">
          {t('缓存')}
        </span>
        <span
          className="min-w-0 flex-1 truncate text-[11.5px] text-ink-soft"
          title={[url, error].filter(Boolean).join('\n')}
        >
          {t('页面打不开（{0}），先看上次抓取的内容', error)}
        </span>
        <span className="shrink-0 text-[10.5px] tabular-nums text-ink-faint">{cachedAtLabel(cachedAt)}</span>
        <button
          type="button"
          onClick={onRetry}
          className="flex shrink-0 items-center gap-1 rounded-md border border-line px-2 py-0.5 text-[11.5px] text-ink transition hover:bg-line/50"
        >
          <RefreshCw size={11} />
          {t('重试')}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[76ch] whitespace-pre-wrap px-8 py-6 text-[13px] leading-[1.8] text-ink">
          {content}
        </div>
      </div>
    </div>
  )
}
