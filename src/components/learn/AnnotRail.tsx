/**
 * The vertical toolbar (40px) on the left of web tabs: the web page itself has no toolbar, so this
 * column provides the entries. It is a real column in the page layout — it occupies width and does
 * not float over the web page blocking the body. The first entry is 'annotation stats': hovering
 * pops an annotation tip to the right (the list is no longer a full side panel, see AnnotStatsTip);
 * the second is 'translate whole page': the button shows a live progress ring, and the hover tip
 * says whether translation is in progress (see WebTranslateButton).
 *
 * Do not use this for document pages: those hook into their existing DocFloat, see annotStatsHost.
 */
import type { Annotation } from '../../learn/types'
import { AnnotStatsButton } from './AnnotStatsTip'
import { SideRail } from './surface/SideRail'
import { PluginSurfaceTools } from '../plugins/PluginSurfaceTools'
import { WebTranslateButton } from './web/WebTranslateButton'
import type { WebTranslateRail } from './web/webTranslateProgress'

/** 40px is the product spec (same width as the document-page vertical toolbar). */
export const ANNOT_RAIL_W = 40

export interface AnnotRailProps {
  annotations: Annotation[]
  onLocate: (a: Annotation) => void
  /** Edit this entry: open the annotation input box inside the web tab directly. */
  onEdit: (a: Annotation) => void
  onDelete: (a: Annotation) => void
  /** Only web tabs have whole-page translation; omit this button for document pages. */
  translation?: WebTranslateRail
}

export default function AnnotRail({ annotations, onLocate, onEdit, onDelete, translation }: AnnotRailProps) {
  return (
    <SideRail variant="column" width={ANNOT_RAIL_W} attrs={{ 'data-annot-rail': '' }}>
      <AnnotStatsButton variant="rail" annotations={annotations} onLocate={onLocate} onEdit={onEdit} onDelete={onDelete} />
      {translation && <WebTranslateButton {...translation} />}
      {/* Plugin entries on this rail (built-in buttons on top, plugin buttons follow) */}
      <PluginSurfaceTools surface="web" />
    </SideRail>
  )
}
