/**
 * Audio/video source plugin — a source registered in the plugin manager via
 * `unyra.registerMediaSource`.
 *
 * The app itself has zero platform knowledge: the video study page only knows the contract (stream +
 * transcript); every concrete platform (Bilibili, podcast sites, ...) lives in
 * `{dataRoot}/plugins/{uuid}/main.tsx`.
 *
 * Dispatch order: match → resolve → host-side unified normalization (normalizeTranscript) and
 * **duration reconciliation**. Plugins only deliver 'roughly right' output; semantic consistency is
 * closed centrally by the host.
 *
 * The only external touchpoint plugins get is `UnyraApi` (see lib/pluginApi): network goes through
 * main-process channels, config and private data live in each plugin's own directory.
 */
import { t } from '../i18n'
import { pluginApiOf, pluginMediaSources } from './plugins'
import type { PluginMediaSource, UnyraApi } from './pluginApi'
import { formatClock, normalizeTranscript } from '../video/transcript'
import type { Transcript, VideoSource } from '../video/types'

export type VideoPlugin = PluginMediaSource
export type VideoPluginCtx = UnyraApi

/** Loaded audio/video sources */
export function videoSourcePlugins(): VideoPlugin[] {
  return pluginMediaSources()
}

/** Assemble the source context: global API + the current video's createFields values. */
function ctxOf(plugin: VideoPlugin, extra?: Record<string, string | number | boolean>): VideoPluginCtx {
  return pluginApiOf(plugin.pluginId, extra)
}

const NO_PLUGIN_HINT = () =>
  t('No plugin supports this input: {0}. Install and configure a media source plugin in Settings → Plugins.')

/**
 * Transcript/video **duration reconciliation**: when the transcript tail exceeds the video duration
 * markedly (beyond a 5s margin and another 10%), it is judged a platform-side mismatch and rejected.
 * This exists in the wild — Bilibili's AI subtitles once gave a 13:20 transcript for a 7:39 video.
 * Bad subtitles do not enter the panel; transcriptError carries both durations as evidence.
 */
function vetTranscript(source: VideoSource): VideoSource {
  if (!source.transcript || !source.durationMs) return source
  const last = source.transcript.segments[source.transcript.segments.length - 1]
  if (!last) return source
  if (last.endMs > source.durationMs + 5_000 && last.endMs > source.durationMs * 1.1) {
    return {
      ...source,
      transcript: undefined,
      transcriptError: t(
        'Subtitles run to {0} but video is only {1}—platform subtitle mismatch blocked',
        formatClock(last.endMs),
        formatClock(source.durationMs),
      ),
    }
  }
  return source
}

/** Find the source that claims this input; a plugin erroring itself counts only as a non-match (errors do not escape) */
export function matchVideoPlugin(input: string): { plugin: VideoPlugin; matched: { input: string } } | null {
  for (const plugin of videoSourcePlugins()) {
    try {
      const matched = plugin.match(input)
      if (matched) return { plugin, matched }
    } catch {
      continue
    }
  }
  return null
}

/** Resolve once: match → resolve → normalize/validate + duration reconciliation. The original error message is rethrown verbatim */
export async function resolveVideoSource(
  input: string,
  fields?: Record<string, string | number | boolean>,
): Promise<VideoSource> {
  const hit = matchVideoPlugin(input)
  if (!hit) throw new Error(NO_PLUGIN_HINT().replace('{0}', input.slice(0, 80)))
  const source = await hit.plugin.resolve(ctxOf(hit.plugin, fields), hit.matched)
  const normalized = source.transcript
    ? { ...source, transcript: normalizeTranscript(source.transcript) }
    : source
  return vetTranscript(normalized)
}

/** Take one transcript only (used by batch collection export): if the plugin has a dedicated path use it, otherwise pick transcript after full resolution */
export async function resolveVideoTranscript(
  input: string,
  fields?: Record<string, string | number | boolean>,
): Promise<Transcript> {
  const hit = matchVideoPlugin(input)
  if (!hit) throw new Error(NO_PLUGIN_HINT().replace('{0}', input.slice(0, 80)))
  const ctx = ctxOf(hit.plugin, fields)
  const transcript = hit.plugin.resolveTranscript
    ? await hit.plugin.resolveTranscript(ctx, hit.matched)
    : (await hit.plugin.resolve(ctx, hit.matched)).transcript
  if (!transcript) throw new Error(t('This source has no usable subtitles'))
  return normalizeTranscript(transcript)
}
