/**
 * PaddleOCR-VL grounding logprobs reconstruction (electron/capabilities/local.ts).
 *
 * llama.cpp treats `<|LOC_n|>` as a special token: invisible in content, it can only be recovered from the logprobs id
 * by reverse inference. This locks "bytewise accumulation then UTF-8 decode" and the `<|LOC_0|>` base offset, preventing Chinese
 * from becoming garbled after BPE byte splitting.
 */
import { describe, expect, it } from 'vitest'
import { assemblePaddleGroundedText } from '../electron/capabilities/local'

const bytes = (s: string) => [...Buffer.from(s, 'utf8')]

describe('assemblePaddleGroundedText', () => {
  it('用 LOC 基址还原 8 个位置标记', () => {
    const base = 100297
    const items = [
      { id: 1715, token: '第一行', bytes: bytes('第一行') },
      ...[56, 176, 370, 176, 370, 358, 56, 358].map((n) => ({ id: base + n, token: '', bytes: [] })),
    ]
    expect(assemblePaddleGroundedText(items, base)).toBe(
      '第一行<|LOC_56|><|LOC_176|><|LOC_370|><|LOC_176|><|LOC_370|><|LOC_358|><|LOC_56|><|LOC_358|>',
    )
  })

  it('BPE 把一个汉字拆成多个字节 token 时仍能拼回', () => {
    const raw = Buffer.from('文字', 'utf8')
    const items = [
      { id: 1, token: '', bytes: [...raw.subarray(0, 1)] },
      { id: 2, token: '', bytes: [...raw.subarray(1, 4)] },
      { id: 3, token: '', bytes: [...raw.subarray(4)] },
    ]
    expect(assemblePaddleGroundedText(items, null)).toBe('文字')
  })

  it('服务直接返回 <|LOC_n|> 文本时原样保留', () => {
    const items = [
      { id: 1, token: 'A', bytes: bytes('A') },
      { id: 2, token: '<|LOC_9|>', bytes: [] },
    ]
    expect(assemblePaddleGroundedText(items, null)).toBe('A<|LOC_9|>')
  })

  it('跳过 EOS 与空 token', () => {
    const items = [
      { id: 1, token: 'A', bytes: bytes('A') },
      { id: 2, token: '</s>', bytes: [] },
      { id: 3, token: '', bytes: [] },
    ]
    expect(assemblePaddleGroundedText(items, null)).toBe('A')
  })
})
