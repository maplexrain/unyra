import { describe, expect, it } from 'vitest'
import {
  PADDLE_OCR_FILES,
  PADDLE_OCR_SERVED_MODEL,
  PADDLE_OCR_TOTAL_BYTES,
  PADDLE_RUNTIME_ASSETS,
  PADDLE_RUNTIME_TOTAL_BYTES,
} from '../shared/paddleOcr'

describe('PaddleOCR-VL-1.8 模型清单', () => {
  it('包含 llama.cpp 需要的权重、视觉投影器和聊天模板', () => {
    expect(PADDLE_OCR_FILES.map((f) => f.name)).toEqual([
      'PaddleOCR-VL-1.8-GGUF.gguf',
      'PaddleOCR-VL-1.8-GGUF-mmproj.gguf',
      'chat_template.jinja',
    ])
    expect(PADDLE_OCR_TOTAL_BYTES).toBe(935_768_736 + 881_770_560 + 1_831)
  })

  it('默认服务端模型名稳定', () => {
    expect(PADDLE_OCR_SERVED_MODEL).toBe('PaddleOCR-VL-1.8-0.9B')
  })

  it('运行环境包含 Vulkan 与 CPU 兜底，且都有固定校验和', () => {
    expect(PADDLE_RUNTIME_ASSETS.map((a) => a.kind)).toEqual(['vulkan', 'cpu'])
    expect(PADDLE_RUNTIME_TOTAL_BYTES).toBe(38_680_276 + 25_631_335)
    for (const asset of PADDLE_RUNTIME_ASSETS) {
      expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(asset.bytes).toBeGreaterThan(0)
      expect(asset.url).toContain('github.com')
    }
  })
})
