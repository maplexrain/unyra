/**
 * Built-in setting module: capability integration (Settings → Models → Capabilities):
 * TTS / STT / OCR modes and microphone noise reduction.
 * Form reuses the real CapabilitiesPage settings UI.
 */
import {
  CAPS_OCR_PURPOSES,
  CAPS_STT_LANGUAGES,
  DEEPSEEK_TTS_VOICES,
  DEFAULT_CAPABILITIES,
  type AiCapabilities,
  type CapabilityMode,
  type OcrMode,
  type TtsMode,
} from '../../ai/capabilitySettings'
import { loadAiSettings, saveAiSettings } from '../../ai/settings'
import { loadVoiceSettings, setVoiceSetting } from '../../lib/voice/settings'
import { CapabilitiesPage } from '../../components/settings/CapabilitiesPage'
import { registerSettingModule } from '../registry'
import { noopToast } from './appearanceShared'

const TTS_MODES: Array<{ value: TtsMode; label: string }> = [
  { value: 'system', label: 'System speech' },
  { value: 'off', label: 'Off' },
  { value: 'deepseek', label: 'DeepSeek Official' },
  { value: 'local', label: 'Local adapter' },
]

const STT_MODES: Array<{ value: CapabilityMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'deepseek', label: 'DeepSeek Official' },
  { value: 'local', label: 'Local adapter' },
]

const OCR_MODES: Array<{ value: OcrMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'system', label: 'System built-in' },
  { value: 'deepseek', label: 'DeepSeek Official' },
  { value: 'local', label: 'Local adapter' },
  { value: 'paddle', label: 'PaddleOCR local model' },
]

const STT_LANGUAGE_LABEL: Record<string, string> = {
  auto: 'Auto detect',
  zh: 'Chinese',
  en: 'English',
  ja: 'Japanese',
  ko: 'Korean',
  yue: 'Cantonese',
}

const OCR_PURPOSE_LABEL: Record<string, string> = {
  text_recognition: 'Fast (plain text, no selection layer)',
  rich_layout_recognition: 'Layout-aware (positioned text, selectable & copyable)',
}

function CapabilitiesForm() {
  return <CapabilitiesPage onToast={noopToast} />
}

registerSettingModule({
  id: 'ai.capabilities',
  title: 'Capabilities & voice input',
  description: 'How TTS, STT, and OCR are integrated, plus microphone noise reduction.',
  fields: [
    {
      key: 'ttsMode',
      type: 'select',
      label: 'Text-to-speech mode',
      description: 'Speech synthesis used for reading aloud / listening',
      options: TTS_MODES.map((m) => ({ value: m.value, label: m.label })),
    },
    {
      key: 'ttsVoiceId',
      type: 'select',
      label: 'DeepSeek voice',
      description: 'Voice used by the official DeepSeek TTS',
      options: DEEPSEEK_TTS_VOICES.map((v) => ({ value: v.id, label: v.label })),
    },
    {
      key: 'sttMode',
      type: 'select',
      label: 'Speech-to-text mode',
      description: 'Recognition engine used for voice input',
      options: STT_MODES.map((m) => ({ value: m.value, label: m.label })),
    },
    {
      key: 'sttLanguage',
      type: 'select',
      label: 'Recognition language',
      description: 'Language hint for speech recognition',
      options: CAPS_STT_LANGUAGES.map((l) => ({ value: l, label: STT_LANGUAGE_LABEL[l] ?? l })),
    },
    {
      key: 'ocrMode',
      type: 'select',
      label: 'OCR mode',
      description: 'Engine used for image text / layout recognition',
      options: OCR_MODES.map((m) => ({ value: m.value, label: m.label })),
    },
    {
      key: 'ocrPurpose',
      type: 'select',
      label: 'OCR level',
      description: 'Recognition mode for the official DeepSeek OCR',
      options: CAPS_OCR_PURPOSES.map((p) => ({ value: p, label: OCR_PURPOSE_LABEL[p] ?? p })),
    },
    {
      key: 'noiseGate',
      type: 'number',
      label: 'Microphone noise reduction',
      description: '0–100; higher values are less likely to treat ambient noise as speech',
      min: 0,
      max: 100,
      step: 1,
    },
  ],
  get: () => {
    const caps = loadAiSettings().capabilities ?? DEFAULT_CAPABILITIES
    const voice = loadVoiceSettings()
    return {
      ttsMode: caps.tts.mode,
      ttsVoiceId: caps.tts.voiceId ?? DEEPSEEK_TTS_VOICES[0]?.id ?? 'stella',
      sttMode: caps.stt.mode,
      sttLanguage: caps.stt.language ?? 'auto',
      ocrMode: caps.ocr.mode,
      ocrPurpose: caps.ocr.purpose,
      noiseGate: voice.noiseGate,
    }
  },
  set: (patch) => {
    const cur = loadAiSettings()
    const base = cur.capabilities ?? DEFAULT_CAPABILITIES
    const next: AiCapabilities = {
      tts: { ...base.tts },
      stt: { ...base.stt },
      ocr: { ...base.ocr },
    }
    if (patch.ttsMode !== undefined) next.tts.mode = patch.ttsMode as TtsMode
    if (patch.ttsVoiceId !== undefined) next.tts.voiceId = String(patch.ttsVoiceId)
    if (patch.sttMode !== undefined) next.stt.mode = patch.sttMode as CapabilityMode
    if (patch.sttLanguage !== undefined) next.stt.language = String(patch.sttLanguage)
    if (patch.ocrMode !== undefined) next.ocr.mode = patch.ocrMode as OcrMode
    if (patch.ocrPurpose !== undefined) next.ocr.purpose = patch.ocrPurpose as AiCapabilities['ocr']['purpose']
    if (patch.noiseGate !== undefined) setVoiceSetting({ noiseGate: patch.noiseGate as number })
    saveAiSettings({ ...cur, capabilities: next })
    return { ok: true }
  },
  form: CapabilitiesForm,
})