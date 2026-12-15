/**
 * Recording noise-reduction preferences (stored in the voice section of setting.yaml).
 *
 * After speech recognition moved to 'Settings → Model → Capability integration' on 2026-11-14,
 * only the **recording pipeline's own parameters** remain here: noise reduction strength. It
 * applies at the mic side (the silence-trim gate, see lib/voice/session's noiseGateOf) and is
 * independent of which recognition engine is used — so recognition language follows the engine
 * (stt.language in ai/capabilities), and whether recognition is on is decided by the engine
 * config; neither belongs here anymore.
 */

import { useEffect, useState } from 'react'
import { readUserSettings, writeUserSettings } from '../userSettings'

export interface VoiceSettings {
  /**
   * Noise reduction strength (0–100): higher values make ambient noise less likely to be taken
   * for speech, but soft speech is easier to miss.
   *
   * This setting must go to the user: mic gain, room noise, and speaking volume vary wildly, so
   * one gate reads 'all noise' on machine A and 'no words at all' on machine B. The default sits
   * left of center (30) — ensure audibility first; slide right if it is too noisy.
   */
  noiseGate: number
}

const DEFAULT: VoiceSettings = { noiseGate: 30 }

function normalize(raw: unknown): VoiceSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT }
  const r = raw as Record<string, unknown>
  const gate =
    typeof r.noiseGate === 'number' && Number.isFinite(r.noiseGate)
      ? Math.min(100, Math.max(0, Math.round(r.noiseGate)))
      : DEFAULT.noiseGate
  return { noiseGate: gate }
}

const listeners = new Set<() => void>()

export function loadVoiceSettings(): VoiceSettings {
  return normalize(readUserSettings('voice'))
}

export function setVoiceSetting(patch: Partial<VoiceSettings>): void {
  writeUserSettings('voice', { ...loadVoiceSettings(), ...patch })
  for (const cb of [...listeners]) cb()
}

export function subscribeVoiceSettings(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** Read by the settings panel layer: a change must surface in the UI immediately */
export function useVoiceSettings(): VoiceSettings {
  const [value, setValue] = useState(loadVoiceSettings)
  useEffect(() => subscribeVoiceSettings(() => setValue(loadVoiceSettings())), [])
  return value
}
