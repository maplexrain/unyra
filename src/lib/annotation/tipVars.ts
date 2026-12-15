/**
 * Writes the annotation popover card's geometry / font sizes from shared/annotationTipDefs into
 * documentElement CSS variables.
 *
 * Why numbers are not hard-coded in CSS: the web page-tab injection script only receives literals.
 * The numbers live in TS in one place; CSS only references the variables, so one change updates
 * all three sides (see --annot-tip-* in annotation.css).
 */
import { annotTipCssVars } from '../../../shared/annotationTipDefs'

export function applyAnnotationTipVars(root: HTMLElement = document.documentElement): void {
  const vars = annotTipCssVars()
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value)
}
