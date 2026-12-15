/**
 * Body of the web card: a **page screenshot** (low-quality JPEG from node data), under the
 * title row.
 *
 * The card deliberately hides the url (that says 'where it came from', not 'what it is'); the
 * page's identity is stated by title + site logo + screenshot, so the same screen survives
 * sharing or being offline. When there is no screenshot yet, a same-height placeholder
 * (dashed border + 'waiting for screenshot') keeps the card height steady so the canvas does
 * not jump.
 *
 * The exception is an **unbound** card (dragged out of the left node list without an address
 * yet): it shows an address input row; binding locks in after one entry (see validateUpdate in
 * learn/v4/kinds/web), and a screenshot appears afterward.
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
  /** Unbound card: write the address from this input row into the node (shown only when url is empty) */
  onBindUrl?: (nodeUuid: string, raw: string) => void
}) {
  const shot = card.web?.shot
  const shotH = webShotHeight(card.web?.shotAspect)
  // Only an **explicit empty string** counts as unbound: legacy cards without a url field (left from the file era)
  // These should not suddenly grow an input; they go through the screenshot / placeholder branch below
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

/** Unbound state: an address input + a 'bind' button (also submits on Enter / blur) */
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
            // Editing allows one more submit: after a bad address is rejected (non-http(s), already bound), the way back must not be closed off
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
