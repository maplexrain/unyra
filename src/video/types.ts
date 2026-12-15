/**
 * **Plugin contract** for video learning (experimental): the only interface between source
 * plugins and the app.
 *
 * The compliance boundary lives on this contract: the app itself provides only three generic
 * things — playback, transcript segment display, and seeking; how to obtain streams and
 * subtitles from a platform is the plugin's own business — the app ships no platform parsers.
 * The contract's core is `StreamHandle` and `Transcript`: whether the plugin takes 'direct
 * subtitles' or 'audio to STT' (the latter not built yet), the final output is a **unified
 * transcript segment**; downstream (panel, future grouping, and agent tools) recognizes only
 * this format.
 *
 * Three hard constraints on the contract (validation in transcript.ts; invalid is rejected
 * wholesale):
 * 1. Times are all **integer milliseconds** — float seconds gain precision glitches through
 *    serialization and rounding, and seek needs integers too;
 * 2. text is **plain text**: no tags, no newlines, no entities;
 * 3. segments are **ascending by startMs, non-overlapping** — where two bilingual subtitle
 *    cues overlap, the plugin merges them or picks the primary language.
 */

/** One timestamped transcript text span (one unit per sentence; half-sentence cues are merged into sentences by the plugin) */
export interface TranscriptSegment {
  /** Start time (integer ms, inclusive) */
  startMs: number
  /** End time (integer ms, exclusive) */
  endMs: number
  /** Plain text: no tags, no newlines, no entities */
  text: string
  /** Speaker (reserved field; MVP does not split speakers; fill in if the plugin can obtain it) */
  speaker?: string
}

/** One complete transcript */
export interface Transcript {
  /** Schema version: caches live long-term; future evolution migrates on it */
  version: 1
  /** How this transcript was obtained: speech recognition, or existing subtitles fetched directly */
  origin: 'stt' | 'subtitle'
  /** Primary language (BCP-47; for bilingual subtitles filled after the plugin picks the primary) */
  language?: string
  /** Transcript segments: ascending by startMs, non-overlapping */
  segments: TranscriptSegment[]
}

/**
 * One playable media stream.
 *
 * url-type addresses are **time-limited** (platform signatures expire in hours): the component
 * re-registers a relay address via video:openStream before every playback, so what is saved here
 * is only what the plugin resolved on the spot. file-type is a local file path (`<video>`
 * consumes file:// directly, the readMedia path), reserved for the MVP.
 */
export type StreamHandle =
  | { kind: 'url'; url: string; headers?: Record<string, string> }
  | { kind: 'file'; path: string }

/** Everything a plugin hands over after resolving one input (link / id / file path) */
export interface VideoSource {
  /** Stable identity (e.g. `bili:BV1xx411c7mD:p1`); future transcript caches key on it */
  mediaId: string
  /** Display title */
  title: string
  /** Total duration (ms; fill if available) */
  durationMs?: number
  /** Playable stream; omitted when the plugin only transcribes (the user already has the video locally) */
  stream?: StreamHandle
  /** Transcript; omitted when the source has no usable subtitles (not a failure — playback continues) */
  transcript?: Transcript
  /**
   * The plugin's **raw failure message**: it tried to fetch subtitles but blew up midway
   * (download 403, parse failure, …). This differs from 'empty list = no subtitles at all'; the
   * panel says different things based on it — swallowing the failure reason leaves a user with a
   * configured login seeing only a misleading 'please sign in'.
   */
  transcriptError?: string
  /**
   * The **collection / playlist** the video belongs to (given if available, omitted otherwise —
   * not a failure): the UI uses it for same-playlist quick switching. An item's source is an
   * input string that **the same plugin can resolve again** (for Bilibili, a video link);
   * switching = running resolve again on it.
   */
  collection?: {
    name: string
    items: Array<{
      source: string
      title: string
      durationMs?: number
      /** Whether this is the currently resolved item */
      current?: boolean
    }>
  }
  /**
   * The current video's **episode (playlist entry) list**: same shape as the collection;
   * hierarchy is collection > video > episode. Each item's source carries `?p=N` (the plugin
   * reads this parameter to switch episodes); batch export fetches subtitles per episode on it.
   * Omitted for single-episode videos (the episode list of one entry is noise).
   */
  pages?: Array<{
    source: string
    page: number
    title: string
    durationMs?: number
    /** Whether this is the currently resolved episode */
    current?: boolean
  }>
}

/*
 * The plugin's behavior contract (match / resolve / config panel) is not in this file: it lives
 * in VideoPlugin of lib/videoPlugins (alias of PluginMediaSource, hosted by lib/plugins). Only
 * **data structures** are kept here — what the plugin hands over looks like, and consumers
 * recognize only this copy.
 */
