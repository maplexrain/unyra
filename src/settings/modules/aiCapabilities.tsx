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
  { value: 'system', label: '系统朗读' },
  { value: 'off', label: '关闭' },
  { value: 'deepseek', label: 'DeepSeek 官方' },
  { value: 'local', label: '本地适配器' },
]

const STT_MODES: Array<{ value: CapabilityMode; label: string }> = [
  { value: 'off', label: '关闭' },
  { value: 'deepseek', label: 'DeepSeek 官方' },
  { value: 'local', label: '本地适配器' },
]

const OCR_MODES: Array<{ value: OcrMode; label: string }> = [
  { value: 'off', label: '关闭' },
  { value: 'system', label: '系统内置' },
  { value: 'deepseek', label: 'DeepSeek 官方' },
  { value: 'local', label: '本地适配器' },
  { value: 'paddle', label: 'PaddleOCR 本地模型' },
]

const STT_LANGUAGE_LABEL: Record<string, string> = {
  auto: '自动检测',
  zh: '中文',
  en: '英语',
  ja: '日语',
  ko: '韩语',
  yue: '粤语',
}

const OCR_PURPOSE_LABEL: Record<string, string> = {
  text_recognition: '快速识别（纯文字抽取，不可选区）',
  rich_layout_recognition: '版面识别（带定位坐标，可选区复制）',
}

function CapabilitiesForm() {
  return <CapabilitiesPage onToast={noopToast} />
}

registerSettingModule({
  id: 'ai.capabilities',
  title: '能力接入与语音输入',
  description: '文字转语音（TTS）、语音转文字（STT）、图文识别（OCR）的接入方式，以及麦克风降噪强度。',
  fields: [
    {
      key: 'ttsMode',
      type: 'select',
      label: '文字转语音模式',
      description: '朗读 / 听讲解使用的语音合成方式',
      options: TTS_MODES.map((m) => ({ value: m.value, label: m.label })),
    },
    {
      key: 'ttsVoiceId',
      type: 'select',
      label: 'DeepSeek 音色',
      description: 'DeepSeek 官方 TTS 使用的音色',
      options: DEEPSEEK_TTS_VOICES.map((v) => ({ value: v.id, label: v.label })),
    },
    {
      key: 'sttMode',
      type: 'select',
      label: '语音转文字模式',
      description: '语音输入使用的识别方式',
      options: STT_MODES.map((m) => ({ value: m.value, label: m.label })),
    },
    {
      key: 'sttLanguage',
      type: 'select',
      label: '识别语言',
      description: '语音识别的语言提示',
      options: CAPS_STT_LANGUAGES.map((l) => ({ value: l, label: STT_LANGUAGE_LABEL[l] ?? l })),
    },
    {
      key: 'ocrMode',
      type: 'select',
      label: '图文识别模式',
      description: '图片文字 / 版面识别使用的引擎',
      options: OCR_MODES.map((m) => ({ value: m.value, label: m.label })),
    },
    {
      key: 'ocrPurpose',
      type: 'select',
      label: 'OCR 识别档位',
      description: 'DeepSeek OCR 的识别方式',
      options: CAPS_OCR_PURPOSES.map((p) => ({ value: p, label: OCR_PURPOSE_LABEL[p] ?? p })),
    },
    {
      key: 'noiseGate',
      type: 'number',
      label: '麦克风降噪强度',
      description: '0–100，越高越不容易把环境噪音当成说话',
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