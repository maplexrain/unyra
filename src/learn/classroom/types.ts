/**
 * Core data types and DSL protocol spec for the AI-driven classroom engine
 */

/** Full classroom data structure */
export interface LessonCourse {
  courseId: string
  title: string
  description?: string
  scenes: LessonScene[]
}

/** One scene (state isolation and snapshot baseline) */
export interface LessonScene {
  id: string
  /** Scene title, used for timeline segments and navigation */
  title: string
  /**
   * H5 fragment based on the 1920x1080 logical coordinate system (inline SVG and preset stage class
   * names supported)
   * Constraint: every controlled DOM element must have a unique id attribute
   * Initially hidden elements declare the data-hidden attribute uniformly
   */
  html: string
  /** Optional transition sound name on scene entry (see api.classroom.sounds(), e.g. 'whoosh' / 'swell'; 'none' mutes) */
  sfx?: string
  /** Linear action instruction sequence */
  actions: LessonAction[]
}

export type LessonAction = SpeakAction | VisualAction | WaitAction | CheckpointAction

/** 1. Core narration action (blocking by default) */
export interface SpeakAction {
  type: 'speak'
  /** Plain spoken text handed to the TTS synthesizer (Markdown symbols and non-read noise stripped) */
  text: string
  /** Bottom-screen subtitle display text (defaults to text; supports LaTeX formulas or highlight emphasis) */
  subtitle?: string
  /** Whether to block timeline progression; defaults to true */
  blocking?: boolean
}

/** 2. Semantic DOM visual action (non-blocking by default) */
export interface VisualAction {
  type: 'visual'
  /** Preset controlled visual verb */
  verb: VisualVerb
  /** Target element id (without the '#' prefix) */
  target: string
  /** Verb action params */
  params?: VisualParams
  /** Whether to block timeline progression; defaults to false */
  blocking?: boolean
}

export interface VisualParams {
  /** Animation duration (ms), default 450ms */
  duration?: number
  /** Relative X-axis offset (1920 pixel system) */
  x?: number
  /** Relative Y-axis offset (1080 pixel system) */
  y?: number
  /** Target zoom ratio */
  scale?: number
  /** Emphasis color (Hex or CSS variable, for highlight / glow / shimmer / ripple) */
  color?: string
  /** Replacement text content (for updateText / typewriter) */
  text?: string
  /** anime.js animation preset name (for the animate verb) */
  animation?: string
  /** countUp animation target value */
  end?: number
  /** countUp animation start value (default 0) */
  start?: number
  /** countUp animation prefix (e.g. "¥", "+") */
  prefix?: string
  /** countUp animation suffix (e.g. "%", "ms") */
  suffix?: string
  /** Sound name triggered alongside this action (see api.classroom.sounds(); pass 'none' to override and turn off the built-in sound) */
  sfx?: string
}

/** 3. Explicit wait action (for narration breathing-room pauses) */
export interface WaitAction {
  type: 'wait'
  /** Pause duration (ms) */
  duration: number
  blocking: true
}

/** @deprecated The classroom now plays continuously; checkpoints in legacy courseware are skipped by the runtime, do not generate them in new courseware */
export interface CheckpointAction {
  type: 'checkpoint'
  /** Thinking prompt copy */
  title?: string
  /** Checkpoint popup sound (default 'bell'; pass 'none' to mute) */
  sfx?: string
  blocking: true
}

/** Controlled visual verb enum */
export type VisualVerb =
  | 'appear' // [State] Remove data-hidden, fade in and float up slightly
  | 'disappear' // [State] Fade out and set data-hidden
  | 'highlight' // [State] Add highlight glow class
  | 'unhighlight' // [State] Remove highlight glow class
  | 'dimOthers' // [State] Focus target, dim sibling elements and soften depth of field
  | 'resetFocus' // [State] Restore sibling elements' opacity and sharpness
  | 'move' // [State] Smoothly shift (x, y) relative to the current position
  | 'scale' // [State] Smoothly zoom to the given ratio
  | 'drawSvg' // [State] SVG stroke drawing animation
  | 'updateText' // [State] Smoothly update the target element's text
  | 'pulse' // [Transient] Pulse a slight in-place zoom once, then restore
  // anime.js built-in animation verbs
  | 'animate' // [Animation] Generic animation verb; preset name given by params.animation
  | 'bounce' // [Animation] Bounce spring effect
  | 'shake' // [Animation] Shake left-right warning effect
  | 'wobble' // [Animation] Swing playful effect
  | 'float' // [Animation] Gentle float-up effect
  | 'flip' // [Animation] 3D flip effect
  | 'popIn' // [Animation] Elastic zoom-in entrance
  | 'zoomIn' // [Animation] Focus-zoom effect
  | 'riseIn' // [Animation] Morning-mist rise entrance
  | 'unfold' // [Animation] Book-page vertical unfold entrance
  | 'stamp' // [Animation] Seal-stamp landing entrance
  | 'blurIn' // [Animation] Halo depth-of-field focus entrance
  | 'rotate' // [Animation] Clockwise rotation effect
  | 'glow' // [Animation] Breathing halo effect
  | 'shimmer' // [Animation] Light streak diagonal sweep effect
  | 'ripple' // [Animation] Ripple expanding-ring focus effect
  | 'spotlight' // [Animation] Stage spotlight lift effect
  | 'heartbeat' // [Animation] Double-beat heartbeat rhythm effect
  | 'jello' // [Animation] Soft jelly elastic effect
  | 'swing' // [Animation] Pendulum sway effect
  | 'rubberBand' // [Animation] Rubber-band tension stretch effect
  | 'flash' // [Animation] Double-flash warning effect
  | 'tada' // [Animation] Fireworks celebration burst effect
  | 'countUp' // [Animation] Number count-up animation
  | 'typewriter' // [Animation] Typewriter character-by-character reveal
  | 'slideInLeft' // [Animation] Slide in from the left
  | 'slideInRight' // [Animation] Slide in from the right
  | 'slideInTop' // [Animation] Drop in from above
  | 'slideInBottom' // [Animation] Emerge from below

/** Runtime task control handle */
export interface RunningTask {
  pause: () => void
  resume: () => void
  abort: () => void
  instantFinish: () => void
  finished: Promise<void>
}

/** External unified TTS adapter contract */
export interface ITTSAdapter {
  speak: (text: string, rate?: number) => TTSPlaybackHandle
  preload?: (text: string, rate?: number) => Promise<void>
}

export interface TTSPlaybackHandle {
  pause: () => void
  resume: () => void
  stop: () => void
  finished: Promise<void>
  /** Resolve when the underlying audio is truly ready and starts sounding (for precise audio-visual alignment) */
  ready?: Promise<void>
}

/** Subtitle appearance style config */
export interface SubtitleStyleConfig {
  /** Font size (px), default 22 */
  fontSize: number
  /** Text color (Hex or CSS color value), default #ffffff */
  color: string
  /** Stroke color, default #000000 */
  strokeColor: string
  /** Stroke width (px), default 1.5 */
  strokeWidth: number
  /** Background mode: no-background pure stroke / semi-transparent light halo / solid black background */
  bgMode: 'none' | 'translucent' | 'solid'
}

export interface SubtitleSettings {
  showSubtitle: boolean
  style: SubtitleStyleConfig
}

export const DEFAULT_SUBTITLE_SETTINGS: SubtitleSettings = {
  showSubtitle: true,
  style: {
    fontSize: 22,
    color: '#ffffff',
    strokeColor: '#000000',
    strokeWidth: 1.0,
    bgMode: 'translucent',
  },
}

/** Beat timeline marker node */
export interface TimelineBeat {
  beatId: string
  sceneIndex: number
  sceneTitle: string
  /** Start action index of this beat */
  startActionIndex: number
  /** End action index of this beat */
  endActionIndex: number
  /** Beat summary label */
  label: string
  /** Beat detail outline preview (for Hover Tooltip display) */
  snippet?: string
  /** Number of visual actions in this beat */
  visualActionCount: number
  /** Outline text list of visual actions in this beat (e.g. "highlight #card", "fade in #feat") */
  visualDetails?: string[]
}

export type PlaybackStatus = 'idle' | 'playing' | 'paused' | 'ended'

export interface SchedulerSnapshot {
  status: PlaybackStatus
  sceneIndex: number
  actionIndex: number
  activeBeatIndex: number
  subtitle?: string
  playbackRate: number
}

/** Classroom node persisted entity structure */
export interface ClassroomEntity {
  id: string
  title: string
  description?: string
  goalId?: string
  createdAt: number
  updatedAt: number
  course: LessonCourse
  /** Associated child node id list (note / exam / superdoc / file) */
  childNodeIds?: string[]
}
