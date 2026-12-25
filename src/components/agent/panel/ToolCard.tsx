/**
 * Tool-call bubble: one tool call (now only execute, plus old tool names from historical
 * sessions).
 *
 * **Shell-less**: no border or background, same plain rules as the thinking bubble — collapsed
 * it shows title and status, expanded it shows code and result; height transition goes through
 * moji-fold, content mount timing is in useFold, and a 'collapse' sits at the bottom. It is
 * either a nested item in a message group (MessageBubble's ProcessGroup) or stands alone as its
 * own row. Images the tool glanced at along the way do not go into the folded area — 'which
 * image it actually looked at' is what this step most needs to show.
 * Argument and narration layout is in toolArgsView.tsx, title translation in toolLabel.ts, the
 * image component in Images.tsx.
 */

import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Loader2, Wrench } from 'lucide-react'
import type { AgentPart, MessageImage } from '../../../agent/types'
import CodePane from '../CodePane'
import { toolResultView } from '../../../lib/toolView'
import { BubbleImage, ImageLightbox } from './Images'
import { CallSummary, MetaLines, SoftLead, paramOf } from './toolArgsView'
import { toolLabel } from './toolLabel'
import { useFold } from './useFold'
import { t } from '../../../i18n'

export function ToolCard({ part }: { part: Extract<AgentPart, { type: 'tool' }> }) {
  const { open, shown, toggle } = useFold()
  const [preview, setPreview] = useState<MessageImage | null>(null)
  const running = part.status === 'running'
  const failed = part.status === 'error'
  /**
   * Call-level failure: the code ran through, but some api calls inside did not take effect (see
   * soft in agent/types).
   * It is not 'this step failed' — status is still complete; a warning-colored dot and summary
   * row point it out, and expanding shows which ones did not take effect.
   */
  const soft = !running && !failed && !!part.soft
  const param = useMemo(() => paramOf(part), [part])
  const result = useMemo(() => (part.result ? toolResultView(part.result) : null), [part.result])

  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        title={soft ? t('The code ran, but some api calls did not take effect') : undefined}
        className="flex w-full items-center gap-1.5 py-0.5 text-left text-[12.5px] text-ink-soft transition hover:text-ink"
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        {running ? (
          <Loader2 size={12} className="animate-spin text-seal-deep" />
        ) : (
          <Wrench
            size={12}
            className={failed ? 'text-seal' : soft ? 'text-warn' : 'text-ok-text'}
          />
        )}
        <span className={'font-medium ' + (failed ? 'text-seal' : '')}>
          {toolLabel(part.name, part.args)}
        </span>
        <span
          className={
            'ml-auto truncate text-[11.5px] ' +
            (soft ? 'text-warn' : failed ? 'text-seal' : 'text-ink-faint')
          }
        >
          {running ? t('Running') : failed ? t('Failed') : t('Done')}
        </span>
      </button>
      {/* Images attached by the tool (the Agent attached an image via the image-reading / screenshot api). Shown even while collapsed: 'which image it actually looked at' is what this step most needs to show; hiding it in the expanded area means it is not shown at all. */}
      {!!part.images?.length && (
        <div className="flex flex-wrap gap-1.5 py-1.5">
          {part.images.map((img) => (
            <BubbleImage key={img.id} image={img} onOpen={() => setPreview(img)} />
          ))}
        </div>
      )}
      <div className={'moji-fold' + (open ? ' moji-fold-open' : '')}>
        <div>
          {shown && (
            <>
              {param && (
                <div className="py-1.5">
                  <div className="mb-1 text-[11.5px] uppercase tracking-wider text-ink-faint">
                    {part.name === 'execute' ? t('Code') : part.name === 'rexecute' ? t('Replace rule') : t('Parameters')}
                  </div>
                  <CodePane text={param.text} lang={param.lang} />
                </div>
              )}
              {!running && result && (
                <div className="py-1.5">
                  <div className="mb-1 text-[11.5px] uppercase tracking-wider text-ink-faint">{t('Result')}</div>
                  {/* The ones that did not take effect: the head line is tinted warning with an octagon cross, no longer framed with a yellow background (the side note does not steal focus from the body) */}
                  {result.lead &&
                    (soft ? (
                      <SoftLead text={result.lead} />
                    ) : (
                      <MetaLines text={result.lead} className="mb-1.5" />
                    ))}
                  {result.body && (
                    <CodePane text={result.body} lang={result.lang} wrap={result.lang === 'text'} />
                  )}
                  {result.tail &&
                    (result.tail.includes('calls:') ? (
                      <CallSummary text={result.tail} />
                    ) : (
                      <MetaLines text={result.tail} className="mt-1.5" />
                    ))}
                </div>
              )}
              <button
                type="button"
                onClick={toggle}
                className="py-0.5 text-[12px] text-ink-faint transition hover:text-ink-soft"
              >
                {t('Collapse')}
              </button>
            </>
          )}
        </div>
      </div>
      {preview && <ImageLightbox image={preview} onClose={() => setPreview(null)} />}
    </div>
  )
}
