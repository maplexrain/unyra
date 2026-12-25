/**
 * Single source of truth for the classroom course structure contract: the api.classroom.schema()
 * payload.
 *
 * Structure, verb boundary, layout constants, the index of 31 built-in components, the 22
 * built-in sound effect entries, and a minimal sample are given all at once; the prompt rules
 * only reference, never duplicate.
 *
 * Canvas constants (1920×1080 / padding / preset classes) follow src/styles/stage-kit.css and
 * StageViewport.ts; this file is a prompt-facing mirror of those.
 */

export interface StagePresetClass {
  name: string
  desc: string
}

/** Stage layout constants (prompt-facing; the real values live in stage-kit.css / StageViewport.ts) */
export const CLASSROOM_LAYOUT = {
  canvas: '1920x1080 logical canvas (scaled uniformly at render time; write values directly in this coordinate space)',
  padding: '56px 80px 120px — the bottom 120px is the subtitle safe area; never place important content at the very bottom',
  usable: 'about 1760x904',
  baseFontSize: '28px (stage-inherited font size, line-height 1.5)',
  presetClasses: [
    { name: 'stage-header', desc: 'flex space-between header row (with bottom divider)' },
    { name: 'stage-title', desc: '44px/800 large title' },
    { name: 'stage-eyebrow', desc: '14px uppercase tracked eyebrow' },
    { name: 'stage-center', desc: 'full-screen centered container (column, gap 28px)' },
    { name: 'stage-top-title', desc: 'grid layout "title row + content row"' },
    { name: 'stage-split', desc: 'left/right two columns (default 1fr 1fr; prefer <ui-split ratio="3:2"> for primary/secondary split)' },
    { name: 'stage-split-3', desc: 'three equal columns (gap 32px)' },
    { name: 'stage-grid-2x2', desc: '2x2 grid (gap 32px)' },
    { name: 'card-glass', desc: 'ink-style architectural surface card (supports card-tone-{seal|sky|ok|warn|purple|sunken})' },
    { name: 'badge-pill + badge-{seal|sky|ok|warn|purple}', desc: 'inline pill badge and five color variants' },
    { name: 'fx-highlight', desc: 'glowing focus box activated by highlight verb (attached automatically by scheduler; do not hand-write)' },
    {
      name: 'ui-* component tags',
      desc: 'Prefer the 31 <ui-*> components (including <ui-pipeline>/<ui-node> causal chains, <ui-diagram> blueprint illustration frames, <ui-breakdown> ratio bars, etc.); see api.classroom.components({ query }) for attributes and child rules (then { tag } for example)',
    },
  ] as StagePresetClass[],
  visualNote:
    'Classroom canvas visuals are their own system (stage-kit): automatically adapt light/dark via paper-ink theme tokens; never hardcode pure white/pure black text colors; document-area typography rules such as "no rounded corners" do not apply to classroom html',
}

/** Minimal complete course sample: intro first, picture before speech, explicit ending; unique id / data-hidden / three action kinds / sfx punctuation */
export const CLASSROOM_COURSE_EXAMPLE = {
  courseId: 'limit-intro',
  title: 'The Intuition of Limits',
  description: 'From whether 0.999… equals 1, grasp infinite approximation',
  scenes: [
    {
      id: 'scene-1',
      title: 'Opening: what this lesson covers',
      html:
        '<div class="stage-center">' +
        '<div id="eyebrow" class="stage-eyebrow" data-hidden>This lesson</div>' +
        '<h2 id="topic" class="stage-title" data-hidden>The Intuition of Limits</h2>' +
        '<div id="question" data-hidden>Does 0.999… really equal 1?</div>' +
        '</div>',
      actions: [
        { type: 'visual', verb: 'appear', target: 'eyebrow', blocking: true },
        { type: 'visual', verb: 'appear', target: 'topic', blocking: true },
        { type: 'wait', duration: 400, blocking: true },
        { type: 'speak', text: 'Hello, today we understand limits' },
        { type: 'speak', text: 'First, let us see what infinite approximation means' },
        { type: 'visual', verb: 'appear', target: 'question', blocking: true, params: { sfx: 'chime' } },
        { type: 'wait', duration: 500, blocking: true },
        { type: 'speak', text: 'Does zero-point-nine-nine recurring really equal one?' },
      ],
    },
    {
      id: 'scene-2',
      title: 'Closing: remember one sentence',
      html:
        '<div class="stage-center">' +
        '<ui-card id="answer" tone="seal" icon="sparkles" data-hidden>Infinite approximation means equality</ui-card>' +
        '</div>',
      actions: [
        { type: 'visual', verb: 'appear', target: 'answer', blocking: true },
        { type: 'wait', duration: 300, blocking: true },
        { type: 'speak', text: 'Infinite approximation means equality' },
        { type: 'speak', text: 'That is all for this lesson; see you next time' },
      ],
    },
  ],
}

/** api.classroom.schema() reply payload (plain JSON, structured-clone safe) */
export function classroomSchemaPayload(): Record<string, unknown> {
  return {
    course: {
      courseId: 'string, optional (falls back to classroom node uuid)',
      title: 'string, course title',
      description: 'string, optional',
      scenes: 'LessonScene[], scene sequence',
    },
    scene: {
      id: 'string, unique scene id',
      title: 'string, scene name (for timeline segment navigation)',
      sfx: 'string, optional — scene transition sound effect (e.g. whoosh / swell / paper; list via api.classroom.sounds(); none for silent)',
      html: 'string, H5 fragment — controlled elements must have a unique id; initially hidden elements declare data-hidden; can use preset stage classes and 31 <ui-*> components (choose via api.classroom.components({ query }) first)',
      actions: 'LessonAction[] — the action list field is actions, not beats; classroom plays continuously and has only speak / visual / wait',
    },
    actions: {
      speak: '{ type:"speak", text, subtitle?, blocking? } — text is the single source for speech and subtitles; each narration line is one natural sentence with no character-count limit (any language); blocking defaults true',
      visual:
        '{ type:"visual", verb, target, params?, blocking? } — verb whitelist from api.classroom.verbs(); target is an element id in this scene html (without #); params.sfx attaches synchronized sound (see api.classroom.sounds(); pass none to disable built-in sound); blocking defaults false',
      wait: '{ type:"wait", duration, blocking: true } — a pause, duration in ms; also used to let the picture settle before speaking',
    },
    verbs:
      'Keep the two effect tables strictly separate: action.verb (timeline-scheduled: riseIn/unfold/stamp/shimmer/spotlight/ripple/dimOthers, etc.) → api.classroom.verbs(); data-anim="name" (plays once on scene mount, not timeline-controlled) → api.classroom.animations(). Putting an animation name into verb silently does nothing. The classroom is continuous video-like playback: no checkpoint, no quizzes, no click-to-continue interaction; before each speak, set up the content with visual (blocking:true or wait if needed), then speak',
    sounds:
      '22 built-in WebAudio real-time synthesized sounds (zero asset dependency) → api.classroom.sounds(). Principle: give only 1-3 dramatic punctuation points per scene (punctuation, not wallpaper); countUp/typewriter/stamp/tada already include matching sounds; seeking auto-mutes',
    layout: CLASSROOM_LAYOUT,
    components:
      'See api.classroom.components({ query }) description and example for ui-* component attributes and child rules (including <ui-step> / <ui-option> / <ui-node> / <ui-timeline-item>) before handwriting classroom html styles',
    example: CLASSROOM_COURSE_EXAMPLE,
  }
}
