/**
 * Manifest of the PaddleOCR-VL-1.8 local model.
 *
 * The model is **not bundled with the app**: a 0.9B vision-language model plus its projector is about
 * 1.7 GB, and shipping it in the installer would make every user pay the download for the few who
 * want it. Once it is selected in settings, the user picks a directory and the main process
 * downloads the files listed here from ModelScope; when that finishes, the directory and the service
 * URL are written into the capability config.
 *
 * Beyond the model, inference needs llama.cpp's llama-server. It is not bundled either: the main
 * process downloads it into runtime/ under the model directory and launches it, so the user needs no
 * environment of their own.
 *
 * The byte counts here are the only completeness criterion (no separate checksum file is fetched):
 * the status page, the progress bar and 'ready' all derive from them, so a 1.7 GB model is never
 * judged by an existence flag alone.
 */

export const PADDLE_OCR_MODEL_ID = 'paddleocr-vl-1.8'
export const PADDLE_OCR_MODEL_NAME = 'PaddleOCR-VL-1.8'
/** Model name registered by the vLLM / llama.cpp server (llama.cpp does not check it; vLLM routes by it) */
export const PADDLE_OCR_SERVED_MODEL = 'PaddleOCR-VL-1.8-0.9B'
/** Matches the llama.cpp example in the PaddleOCR docs; the user can change it in settings */
export const PADDLE_OCR_DEFAULT_BASE_URL = 'http://127.0.0.1:8111/v1'
export const PADDLE_OCR_PORT = 8111
export const PADDLE_OCR_REPO = 'PaddlePaddle/PaddleOCR-VL-1.8-GGUF'

export interface PaddleOcrModelFile {
  name: string
  bytes: number
}

export const PADDLE_OCR_FILES: readonly PaddleOcrModelFile[] = [
  { name: 'PaddleOCR-VL-1.8-GGUF.gguf', bytes: 935_768_736 },
  { name: 'PaddleOCR-VL-1.8-GGUF-mmproj.gguf', bytes: 881_770_560 },
  { name: 'chat_template.jinja', bytes: 1_831 },
]

export const PADDLE_OCR_TOTAL_BYTES = PADDLE_OCR_FILES.reduce((sum, f) => sum + f.bytes, 0)

/** Download source: ModelScope for a direct connection in China, falling back to a HuggingFace mirror. */
export const PADDLE_OCR_DOWNLOAD_SOURCES = [
  `https://modelscope.cn/models/${PADDLE_OCR_REPO}/resolve/master/`,
  `https://hf-mirror.com/${PADDLE_OCR_REPO}/resolve/main/`,
] as const

/* ---------- Inference runtime: prebuilt llama.cpp for Windows ---------- */

/**
 * The llama.cpp version the app downloads. A pinned tag rather than latest: upstream's latest may
 * have no Windows asset, and model/runtime compatibility has to be reproducible.
 */
export const PADDLE_RUNTIME_VERSION = 'b13024'

export type PaddleRuntimeKind = 'vulkan' | 'cpu'

export interface PaddleRuntimeAsset {
  kind: PaddleRuntimeKind
  /** Name shown to the user (settings page / progress text) */
  label: string
  /** Filename of the archive under runtime/.downloads in the model directory */
  zipName: string
  bytes: number
  sha256: string
  url: string
  /** Mirror for when GitHub is unreachable; the archive is still checked by sha256, so a repacked mirror is rejected */
  mirrors?: readonly string[]
}

/**
 * The Vulkan build comes first: on Windows it needs no CUDA Toolkit, and NVIDIA / AMD / Intel drivers
 * usually ship Vulkan. The CPU build is the fallback — it still runs without a usable GPU, just
 * slowly.
 */
export const PADDLE_RUNTIME_ASSETS: readonly PaddleRuntimeAsset[] = [
  {
    kind: 'vulkan',
    label: 'GPU (Vulkan)',
    zipName: 'llama-b13024-bin-win-vulkan-x64.zip',
    bytes: 38_680_276,
    sha256: '7eca536aa65ffae82f83f9a5880ba1d72366c239e43fb3a99be3938e3adf591f',
    url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13024/llama-b13024-bin-win-vulkan-x64.zip',
    mirrors: [
      'https://ghfast.top/https://github.com/ggml-org/llama.cpp/releases/download/b13024/llama-b13024-bin-win-vulkan-x64.zip',
      'https://gh-proxy.com/https://github.com/ggml-org/llama.cpp/releases/download/b13024/llama-b13024-bin-win-vulkan-x64.zip',
    ],
  },
  {
    kind: 'cpu',
    label: 'CPU',
    zipName: 'llama-b13024-bin-win-cpu-x64.zip',
    bytes: 25_631_335,
    sha256: 'd081e58e8c7428774e6bb512cc0c68f35bb274c145e49186369edb1ddba7364a',
    url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13024/llama-b13024-bin-win-cpu-x64.zip',
    mirrors: [
      'https://ghfast.top/https://github.com/ggml-org/llama.cpp/releases/download/b13024/llama-b13024-bin-win-cpu-x64.zip',
      'https://gh-proxy.com/https://github.com/ggml-org/llama.cpp/releases/download/b13024/llama-b13024-bin-win-cpu-x64.zip',
    ],
  },
]

export const PADDLE_RUNTIME_TOTAL_BYTES = PADDLE_RUNTIME_ASSETS.reduce((sum, f) => sum + f.bytes, 0)
