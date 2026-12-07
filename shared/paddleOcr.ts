/**
 * PaddleOCR-VL-1.8 本地模型的清单。
 *
 * 这份模型**不随应用打包**：0.9B 视觉语言模型加上视觉投影器约 1.7 GB，跟着安装包走
 * 只会让每个用户都替少数人付下载代价。设置页选中它以后，由用户挑一个目录，主进程
 * 按这里的文件清单从 ModelScope 下载；下完把目录和服务地址写进能力配置。
 *
 * 除了模型，还要有 llama.cpp 的 llama-server 才能推理。它同样不随应用打包，
 * 由主进程下载到模型目录的 runtime/ 下并拉起；用户不需要自己装环境。
 *
 * 清单里的字节数是下载完整性的唯一判据（不额外下载校验和文件）：状态页、进度条和
 * 「已就绪」都按它算，避免 1.7 GB 的模型只看一个存在性标记。
 */

export const PADDLE_OCR_MODEL_ID = 'paddleocr-vl-1.8'
export const PADDLE_OCR_MODEL_NAME = 'PaddleOCR-VL-1.8'
/** vLLM / llama.cpp 服务端注册的模型名（llama.cpp 不校验，vLLM 用它路由） */
export const PADDLE_OCR_SERVED_MODEL = 'PaddleOCR-VL-1.8-0.9B'
/** 与 PaddleOCR 文档的 llama.cpp 示例保持一致；用户可在设置里改 */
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

/** 下载源：ModelScope 国内直连；失败时回退到 HuggingFace 镜像。 */
export const PADDLE_OCR_DOWNLOAD_SOURCES = [
  `https://modelscope.cn/models/${PADDLE_OCR_REPO}/resolve/master/`,
  `https://hf-mirror.com/${PADDLE_OCR_REPO}/resolve/main/`,
] as const

/* ---------- 推理运行时：llama.cpp 的 Windows 预编译包 ---------- */

/**
 * 应用下载的 llama.cpp 版本。固定 tag 而不是 latest：上游 latest 可能没有
 * Windows 附件，而且模型和运行时的兼容性需要可复现。
 */
export const PADDLE_RUNTIME_VERSION = 'b13024'

export type PaddleRuntimeKind = 'vulkan' | 'cpu'

export interface PaddleRuntimeAsset {
  kind: PaddleRuntimeKind
  /** 给用户看的名字（设置页/进度文案） */
  label: string
  /** 压缩包在模型目录 runtime/.downloads 下的文件名 */
  zipName: string
  bytes: number
  sha256: string
  url: string
  /** GitHub 直连失败时的镜像；包仍按 sha256 校验，镜像改包会被拒绝 */
  mirrors?: readonly string[]
}

/**
 * Vulkan 包优先：在 Windows 上不依赖 CUDA Toolkit，NVIDIA / AMD / Intel 的
 * 显卡驱动通常都带 Vulkan；CPU 包作为兜底，没有可用显卡时仍能跑，只是慢。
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
