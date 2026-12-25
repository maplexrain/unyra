/**
 * Playback channel for video learning: register plugin-resolved stream URLs as media-relay
 * relay addresses.
 *
 * The resolution itself (match → plugin resolve → normalized validation) lives in
 * lib/videoPlugins — plugins are external files installed by the user, and the app itself
 * knows no platform. This file keeps only the concern of how the stream reaches <video>:
 * <video> cannot send Referer/Cookie (anti-leech headers), so the stream is forwarded by the
 * main process with those headers; signed URLs expire, so the address is re-registered before
 * every playback and never persisted to disk.
 */

import { t } from '../i18n'
import { native } from '../lib/native'
import type { VideoSource } from './types'

/** Register a plugin's stream URL as a media-relay relay address (called before every playback) */
export async function openRelayStream(source: VideoSource): Promise<string> {
  const stream = source.stream
  if (!stream) throw new Error(t('This source has no playable stream'))
  if (stream.kind === 'file') throw new Error(t('Local file streams are not wired into the player yet'))
  const res = await native().video.openStream(stream.url, stream.headers)
  if (!res.ok) throw new Error(res.error)
  return res.relayUrl
}
