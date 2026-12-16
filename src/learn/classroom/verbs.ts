/**
 * Single runtime source of truth for the classroom action.verb whitelist.
 *
 * VisualVerb (types.ts) is the compile-time type; validation (audit.ts), self-healing
 * (sanitizer.ts), sandbox verbs(), and ActionCompiler routing all take it from here — the four
 * sides always share one table, instead of each writing its own copy.
 *
 * The two systems stay strictly separate:
 * - This is **action.verb**: scheduled item by item on the timeline (LessonScheduler), split
 *   into state verbs and animation verbs;
 * - data-anim (BUILTIN_ANIMATIONS in registry.ts): plays once on scene-switch mount, not
 *   timeline-controlled. Registry names are also one source of animation verbs (pulse is the
 *   exception, see the ANIME_ACTION_VERBS comment).
 */
import { BUILTIN_ANIMATIONS } from './registry'
import { listPluginClassroomActions } from './pluginRegistry'

export interface VerbInfo {
  verb: string
  desc: string
}

/** State verbs: ActionCompiler.applyFinalState applies the final state (replayable via seek) */
export const STATE_VERBS: VerbInfo[] = [
  { verb: 'appear', desc: 'Remove data-hidden, fade in with slight rise — standard way to reveal initially hidden elements' },
  { verb: 'disappear', desc: 'Fade out and mark data-hidden' },
  { verb: 'highlight', desc: 'Add a glowing highlight box (params.color custom accent)' },
  { verb: 'unhighlight', desc: 'Remove the glowing highlight box' },
  { verb: 'dimOthers', desc: 'Stage spotlight: focus target, dim and blur sibling elements' },
  { verb: 'resetFocus', desc: 'Restore sibling opacity and sharpness' },
  { verb: 'move', desc: 'Smooth offset relative to current position (params.x / y, 1920x1080 pixel space)' },
  { verb: 'scale', desc: 'Smoothly scale to a target factor (params.scale)' },
  { verb: 'drawSvg', desc: 'SVG stroke drawing animation (also wakes data-hidden)' },
  { verb: 'updateText', desc: 'Smoothly update target element text (params.text)' },
  { verb: 'pulse', desc: 'One gentle in-place scale pulse, then restore' },
]

/** One-line description per animation verb (keys aligned with registry's BUILTIN_ANIMATIONS + 'animate') */
const ANIME_VERB_DESC: Record<string, string> = {
  animate: 'Generic animation verb; preset name specified by params.animation',
  riseIn: 'Morning-mist rise entrance (calm, premium reveal)',
  popIn: 'Restrained spring pop-in',
  zoomIn: 'Optical push-in focus zoom',
  blurIn: 'Cinematic depth-of-field blur zoom entrance',
  unfold: 'Scroll unfolding entrance (perfect for steps and theorems)',
  stamp: 'Seal stamp landing (built-in stamp sound; perfect for conclusions and Q.E.D.)',
  slideInLeft: 'Smooth slide in from left',
  slideInRight: 'Smooth slide in from right',
  slideInTop: 'Drop in from top',
  slideInBottom: 'Rise steadily from bottom',
  spotlight: 'Stage spotlight lift and focus',
  shimmer: 'Light streak sweeping diagonally across card surface',
  ripple: 'Concentric ripple ring focus',
  glow: 'Breathing glow halo',
  heartbeat: 'Deep double heartbeat pulse',
  float: 'Gentle cloud float',
  bounce: 'Gravity physical rebound',
  swing: 'Physical pendulum swing from top pivot',
  wobble: 'Playful damped wiggle',
  jello: 'Soft jelly shear bounce',
  rubberBand: 'Rubber-band tension stretch and snap',
  shake: 'Damped left-right error shake (good for warning against pitfalls)',
  flash: 'Double warning flash',
  tada: 'Celebratory burst (built-in Q.E.D. chord sound)',
  rotate: 'Smooth 360-degree rotation',
  flip: '1200px perspective 3D flip',
  countUp: 'Number count-up roll (params.end / start / prefix / suffix, built-in abacus sound)',
  typewriter: 'Typewriter-style character-by-character reveal (built-in key sound)',
}

/**
 * Set of verbs that can wake elements hidden by data-hidden (single source: shared by audit.ts
 * and sanitizer.ts)
 */
export const WAKING_VERBS: ReadonlySet<string> = new Set([
  'appear',
  'drawSvg',
  'riseIn',
  'popIn',
  'zoomIn',
  'blurIn',
  'unfold',
  'stamp',
  'slideInLeft',
  'slideInRight',
  'slideInTop',
  'slideInBottom',
  'flip',
  'bounce',
  'tada',
  'animate',
])

/**
 * action.verb going through the anime.js channel: 'animate' + one-shot entrance effects from
 * the registry. pulse is the exception — it is a state verb (single pulse goes through
 * applyFinalState); the registry's pulse is only the looping form of data-anim, not routed as
 * an action.verb.
 */
export const ANIME_ACTION_VERBS: ReadonlySet<string> = new Set([
  'animate',
  ...BUILTIN_ANIMATIONS.map((d) => d.verb).filter((v) => v !== 'pulse'),
])

/** Full action.verb whitelist (state ∪ animation ∪ plugin actions) — shared by validation and verbs() */
export const VISUAL_VERB_WHITELIST: Set<string> = new Set([
  ...STATE_VERBS.map((v) => v.verb),
  ...ANIME_ACTION_VERBS,
])

/** Custom action verbs registered by plugins; removed from here on unmount, and audit immediately restores the original whitelist. */
export function addPluginActionVerb(verb: string): void {
  const clean = verb.trim()
  if (clean) VISUAL_VERB_WHITELIST.add(clean)
}

export function removePluginActionVerb(verb: string): void {
  const clean = verb.trim()
  if (clean) VISUAL_VERB_WHITELIST.delete(clean)
}

/** verbs() reply: two tables, each with a one-line purpose */
export function verbCatalog(): { state: VerbInfo[]; anime: VerbInfo[] } {
  return {
    state: STATE_VERBS,
    anime: [
      ...[...ANIME_ACTION_VERBS]
        .sort()
        .map((v) => ({ verb: v, desc: ANIME_VERB_DESC[v] ?? 'Custom animation (see api.classroom.animations())' })),
      ...listPluginClassroomActions().map((action) => ({
        verb: action.verb,
        desc: action.description ?? 'Plugin-registered classroom action',
      })),
    ],
  }
}
