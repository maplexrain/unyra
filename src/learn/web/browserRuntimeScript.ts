/**
 * Builder for the lightweight Agent runtime script inside the guest page environment.
 *
 * Core mechanisms:
 * 1. Deep penetration through Shadow DOM and same-origin iframes;
 * 2. Compact semantic index generation (layout containers protected from folding, all
 *    interactive components inside shadow numbered, with href paths);
 * 3. Global addressing based on data-agent-id, an in-memory Map, and Deep QuerySelector
 *    (supports >>> and descendant selectors);
 * 4. Robust real user-level controlled actions (click / fill with self-check comparison / type /
 *    press / scroll / text / inspect / query / waitFor / eval).
 *
 * Split note (verbatim-move refactor): the script body was moved by section into the modules
 * under ./runtimeScript/ — core (base environment and Shadow/iframe penetration queries),
 * indexing (semantic index and query waiting), interact (controlled interaction), capture
 * (element screenshot slicing), markdown (Markdown conversion); each module exports a template
 * string fragment. This file keeps all existing exports and assembles fragments in original
 * order, so the final script is byte-identical to pre-split; the IIFE close-out (ready flag +
 * closure) stays here.
 */

import { RUNTIME_CORE } from './runtimeScript/core';
import { RUNTIME_INDEXING } from './runtimeScript/indexing';
import { RUNTIME_INTERACT } from './runtimeScript/interact';
import { RUNTIME_CAPTURE } from './runtimeScript/capture';
import { RUNTIME_MARKDOWN } from './runtimeScript/markdown';

/** Runtime close-out (moved verbatim from original file lines 1567–1570): set the ready flag, return true, and close the IIFE */
const RUNTIME_CLOSING = `
  window.__agentRuntimeReady = true;
  return true;
})()`;

/** Base runtime bootstrap script (mounts global functions, supports repeated calls and cache refresh) */
export const BROWSER_RUNTIME_INIT_SCRIPT =
  RUNTIME_CORE +
  RUNTIME_INDEXING +
  RUNTIME_INTERACT +
  RUNTIME_CAPTURE +
  RUNTIME_MARKDOWN +
  RUNTIME_CLOSING;

/** Generate the JS wrapper statement invoking a given Agent runtime operation */
export function buildRuntimeExecScript(fnCall: string): string {
  return `(async () => {
    try {
      ${BROWSER_RUNTIME_INIT_SCRIPT};
      return await (${fnCall});
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? err.message : (typeof err === 'string' ? err : JSON.stringify(err)),
      };
    }
  })()`;
}
