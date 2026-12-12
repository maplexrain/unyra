/**
 * 网页卡的卡面正文：一张**页面截图**（节点数据里的低画质 JPEG），标题行下面是它。
 *
 * 卡面刻意不显示 url（那是「从哪来」，不是「是什么」）：这一页的身份由标题 + 站点 logo
 * + 截图三件东西说清，分享给别人/断网时也还是这一屏。
 * 还没有截图时给一块同高的占位（虚线 + 「等待截图」），卡片高度不变，画布不会因此跳一下。
 *
 * 例外是**待绑定**的卡（从顶部节点列表直接拖出来、还没写地址的）：这时卡面上放一条地址
 * 输入框，写一次就绑死（见 learn/v4/kinds/web 的 validateUpdate），之后才长出截图。
 */
import { memo, useEffect, useRef, useState } from 'react'
import { t } from '../../../i18n'
import type { CardView } from './structureView'
import { webShotHeight } from '../../../learn/v4/canvasMetrics'

export const WebCardRow = memo(function WebCardRow({
  card,
  onBindUrl,
}: {
  card: CardView
  /** 待绑定的卡：把这一行输入框里的地址写进节点（只在 url 为空时给） */
  onBindUrl?: (nodeUuid: string, raw: string) => void
}) {
  const shot = card.web?.shot
  const shotH = webShotHeight(card.web?.shotAspect)
  // 只有**明确的空串**才是「待绑定」：老数据里没有 url 字段的卡（file 时代留下来的）
  // 不该突然长出输入框，它们走下面的截图/占位那一支
  const pending = card.web?.url === ''
  const [val, setVal] = useState('')

  useEffect(() => {
    if (pending) setVal('')
  }, [pending, card.uuid])

  if (pending) return <WebBindRow card={card} val={val} setVal={setVal} onBindUrl={onBindUrl} />

  return (
    <div className="min-h-0 flex-1 px-2 pb-2">
      {shot ? (
        <img
          src={shot}
          alt=""
          draggable={false}
          className="block w-full select-none rounded-sm border border-line/50 bg-card object-contain object-top"
          style={{ height: shotH }}
        />
      ) : (
        <div
          className="flex items-center justify-center rounded-sm border border-dashed border-line text-[10.5px] text-ink-faint"
          style={{ height: shotH }}
        >
          {t('打开这一页后会留下截图')}
        </div>
      )}
    </div>
  )
})

/** 待绑定：一条地址输入框 + 「绑定」按钮（回车 / 失焦也提交） */
function WebBindRow({
  card,
  val,
  setVal,
  onBindUrl,
}: {
  card: CardView
  val: string
  setVal: (v: string) => void
  onBindUrl?: (nodeUuid: string, raw: string) => void
}) {
  const committed = useRef(false)
  const commit = () => {
    if (committed.current) return
    const next = val.trim()
    if (!next) return
    committed.current = true
    onBindUrl?.(card.uuid, next)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5 px-2 pb-2 select-none">
      <div className="flex items-center gap-1">
        <input
          type="text"
          value={val}
          onChange={(e) => {
            // 改字就允许再提交一次：写错地址被拒（非 http(s)、已绑定）后不能一次就把路堵死
            committed.current = false
            setVal(e.target.value)
          }}
          onBlur={commit}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            commit()
          }}
          placeholder={t('粘贴网页地址…')}
          title={t('这张网页卡还没有地址：写一次就绑定，之后不再改')}
          className="min-w-0 flex-1 rounded border border-line/70 bg-card px-2 py-1 text-[11px] text-ink outline-none transition placeholder:text-ink-faint focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/20"
        />
      </div>
      <div
        className="flex flex-1 items-center justify-center rounded-sm border border-dashed border-indigo-400/40 text-[10.5px] text-ink-faint"
        style={{ minHeight: webShotHeight() - 34 }}
      >
        {t('待绑定页面：填上地址，这一页的标题与截图会自己补上')}
      </div>
    </div>
  )
}
