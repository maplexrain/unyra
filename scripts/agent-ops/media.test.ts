/**
 * Probe group: image input and resource library persistence (section 5 (images) and section 6 (static /
 * budget and attachments) of the original file).
 *
 * - imageTests: neutral fragment → fields for the three protocols, byte-stable history with images,
 *   vision capability gate;
 * - staticTests: listing must match disk, resource directory moves on rename, reference scanning;
 * - budgetAndAttachTests: images count by piece in the history budget, tool attachments replay as the
 *   next-hop user message.
 *
 * Shared fixtures (ok / NOW / baseStore / childId / rootId / goalId / PNG_UUID / MD_UUID …) live in
 * ./harness.
 */
import type { ChatContent } from '../../src/ai/types'
import { estimateUsage } from '../../src/ai/types'
import {
  budgetChars,
  contentChars,
  imagePart,
  plainText,
  textPart,
  toAnthropicBlocks,
  toCcParts,
  toOpenAiContent,
  toResponsesContent,
} from '../../src/ai/content'
import { MAX_TOOL_IMAGES, TOOL_IMAGE_NOTE, type ConversationMessage } from '../../src/agent/types'
import { goalImagesDir } from '../../src/learn/images'
import { toChatHistory } from '../../src/learn/useAgent'
import { supportsImage, type AiSettings, type InputModality } from '../../src/ai/settings'
import { normalizeLearnStore } from '../../src/learn/store/normalize'
import {
  baseNameOf,
  extOf,
  findResource,
  goalStaticDir,
  refCountOf,
  resourceRel,
  scanRefs,
  uuidFromHref,
} from '../../src/learn/static'
import { setUserScope, userPath } from '../../src/lib/storage'
import type { LearnStore } from '../../src/learn/types'
import { MD_UUID, NOW, PNG_REL, PNG_UUID, baseStore, childId, goalId, ok, rootId, staticStore } from './harness'

/* ---------- 5. Image input (multimodal) ---------- */

/**
 * This section guards the part of the invisible layer most likely to break quietly: how a message with
 * an image becomes fields for the three protocols, whether history replay is byte-stable (the
 * prerequisite for prefix caching), how image references round-trip through chat.json, and whether
 * the UI should allow the request when the model does not accept images. Getting these wrong doesn't
 * fail loudly — it surfaces as a 400 on the real request, or worse, a wholesale invalidation of
 * prefix caching after switching providers, with the user silently paying full price again.
 */
export function imageTests() {
  const withText: ChatContent = [textPart('看这张图'), imagePart('image/png', 'AAAB')]

  // Neutral fragment → wire format for the three protocols
  const openai = toOpenAiContent(withText)
  ok(
    Array.isArray(openai) && openai[0].type === 'text' && openai[0].text === '看这张图',
    'OpenAI：第一块是 text',
    openai,
  )
  ok(
    Array.isArray(openai) &&
      openai[1].type === 'image_url' &&
      openai[1].image_url.url === 'data:image/png;base64,AAAB',
    'OpenAI：图片是 image_url 的 data URL',
    openai,
  )
  ok(toOpenAiContent('纯文本') === '纯文本', 'OpenAI：没有图就仍发字符串（兼容性最好的形态）')
  const anthropic = toAnthropicBlocks(withText)
  ok(
    anthropic[1].type === 'image' && anthropic[1].source.media_type === 'image/png' && anthropic[1].source.data === 'AAAB',
    'Anthropic：base64 放在 source 里，不是 data URL',
    anthropic[1],
  )
  const responses = toResponsesContent(withText)
  ok(
    Array.isArray(responses) && responses[1].type === 'input_image' && responses[1].image_url === 'data:image/png;base64,AAAB',
    'Responses：图片是 input_image 块',
    responses,
  )
  const cc = toCcParts(withText)
  ok(
    Array.isArray(cc) && cc[1].type === 'image' && cc[1].image === 'data:image/png;base64,AAAB',
    'Command Code：图片是裸 data URL 的 image 块（没有 source 包装）',
    cc,
  )
  ok(toCcParts('纯文本') === '纯文本', 'Command Code：没有图仍是字符串')
  ok(plainText(withText) === '看这张图', 'plainText 只取文字（`(no output)` 之类退化用）')
  ok(contentChars(withText) === '看这张图'.length + 4, 'contentChars 是内容的原始大小（预算另走 budgetChars）', contentChars(withText))

  // History replay: image-bearing message → neutral fragment, byte-identical across the two passes
  const messages: ConversationMessage[] = [
    {
      id: 'm1',
      role: 'user',
      parts: [{ type: 'text', text: '这道题怎么做' }],
      ts: NOW,
      images: [
        { id: 'i1', rel: 'docs/微积分/images/i1.png', name: '题.png', mime: 'image/png', bytes: 3, width: 2, height: 2 },
      ],
    },
    { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: '先看已知条件' }], ts: NOW },
  ]
  const table = new Map([['i1', { mime: 'image/png', data: 'AAAB' }]])
  const h1 = toChatHistory(messages, table)
  const h2 = toChatHistory(messages, table)
  ok(JSON.stringify(h1) === JSON.stringify(h2), '带图的历史两次还原逐字节一致（前缀缓存的前提）')
  ok(
    Array.isArray(h1[0].content) && h1[0].content[0].type === 'text' && h1[0].content[1].type === 'image',
    '带图的消息还原成「文本 + 图片」片段',
    h1[0].content,
  )
  ok(typeof h1[1].content === 'string', '纯文本消息仍是字符串')
  const noTable = toChatHistory(messages)
  ok(noTable[0].content === '这道题怎么做', '图片字节读不到时退化成纯文本，不炸整轮请求', noTable[0].content)

  // Estimated usage must not be blown up by base64
  const usage = estimateUsage(h1, undefined, '')
  ok(!usage.estimated || usage.input < 5000, '估算用量不把图片 base64 当文字算', usage.input)

  // Storage round-trip: image references follow state normalization (V4 per-node table + session fields)
  const st = baseStore()
  st.conversations[0] = { ...st.conversations[0], messages }
  const back = normalizeLearnStore(JSON.parse(JSON.stringify(st)))
  ok(back?.conversations[0].messages[0].images?.[0]?.id === 'i1', '图片引用能读回来')
  ok(back?.conversations[0].messages[0].images?.[0]?.rel?.includes('i1.png') === true, '图片引用带路径（字节不进去）', back?.conversations[0].messages[0].images)

  // Prefer dropping a half record (missing rel): keeping it only turns into an unreadable empty image at request time
  const broken = JSON.parse(JSON.stringify(st)) as LearnStore
  const brokenImages = broken.conversations[0].messages[0].images as unknown[]
  brokenImages.push({ id: 'x' })
  const back2 = normalizeLearnStore(broken)
  ok(back2?.conversations[0].messages[0].images?.length === 1, '缺 rel 的半条图片记录被丢掉')
  // The image directory follows the target directory (renaming the title renames the directory, images move too)
  ok(goalImagesDir(st, goalId) === 'goals/g1/images', '图片目录就在目标目录下', goalImagesDir(st, goalId))
  ok(goalImagesDir(st, '不存在的目标') === null, '目标不存在时没有图片目录')

  // Vision capability gate
  const cfg = (protocolOwner: string, modalities: InputModality[]): AiSettings => ({
    providers: [
      {
        id: protocolOwner,
        kind: 'provider',
        label: '',
        baseUrl: '',
        apiKey: 'sk-test',
        models: [{ id: 'm1', name: '', contextWindow: 0, inputModalities: modalities }],
      },
    ],
    global: { providerId: protocolOwner, model: 'm1', effort: 'max' },
  })
  ok(supportsImage(cfg('deepseek', ['text', 'image'])), '模型声明了图像 → 允许贴图')
  ok(!supportsImage(cfg('deepseek', ['text'])), '模型只声明文本 → 不允许贴图')
  ok(supportsImage(cfg('commandcode', ['text', 'image'])), 'Command Code 网关那一路同样支持图片（块数组）')
}

/* ---------- 6. Resource library (static) and tool attachment channels: listing round-trip, rename move, reference scan (section titles and fixtures see ./harness) ---------- */
export function staticTests() {
  const s = staticStore()
  ok(goalStaticDir(s, goalId) === 'goals/g1/static', '资源目录在目标根目录下', goalStaticDir(s, goalId))
  ok(resourceRel(s, goalId, findResource(s, goalId, PNG_UUID)!) === PNG_REL, '资源文件名 = uuid + 原后缀', resourceRel(s, goalId, findResource(s, goalId, PNG_UUID)!))
  ok(findResource(s, goalId, PNG_UUID)!.type === 'binary' && findResource(s, goalId, MD_UUID)!.type === 'text', '类型由后缀判定')
  ok(extOf('题图.PNG') === 'png' && extOf('没有后缀') === '' && baseNameOf('题图.PNG') === '题图', '后缀与展示名的解析')
  ok(uuidFromHref('unyra:static/' + PNG_UUID) === PNG_UUID && uuidFromHref('unyra:nodes/x') === null, '从文档链接里取出 uuid')

  // Listing round-trip: metadata reads back along with state normalization
  const round = normalizeLearnStore(JSON.parse(JSON.stringify(s)))?.resources?.[goalId] ?? []
  ok(round.length === 2 && round[0].uuid === PNG_UUID && round[0].bytes === 2048, '资源清单逐字往返', round)
  ok(round[0].createdAt === NOW && round[0].updatedAt === NOW, '日期字段往返', round[0])
  ok((normalizeLearnStore(JSON.parse(JSON.stringify(baseStore())))?.resources?.[goalId] ?? []).length === 0, '没有资源时不凭空造清单')
  /**
   * Path convention: paths in resource modules are 'relative to the current user' (docs/…); storage adds
   * the users/{uid}/ prefix at persist time. This was once missed, so files landed in docs/ under the
   * data root while the listing went through buildDocs to users/{uid}/docs/ — resources and listing
   * split apart.
   */
  setUserScope('u1')
  ok(userPath('docs/微积分/static/a.png') === 'users/u1/docs/微积分/static/a.png', '用户内路径补上前缀', userPath('docs/微积分/static/a.png'))
  setUserScope(null)
  ok(userPath('docs/x') === null, '未登录时用户内路径解析为 null（调用方按中性值处理）', userPath('docs/x'))

  // Reference scan
  const quoted: LearnStore = {
    ...s,
    nodes: { ...s.nodes, [childId]: { ...s.nodes[childId], data: { ...s.nodes[childId].data, teaching: '看图：![题图](moji:static/' + PNG_UUID + ')' } } },
  }
  const refs = scanRefs(quoted, PNG_UUID)
  ok(refs.length === 1 && refs[0].nodeId === childId && refs[0].count === 1 && !refs[0].foreign, '引用扫描能找到引用它的文档', refs)
  ok(refCountOf(quoted, MD_UUID) === 0, '没被引用的资源引用数为 0')
}

/**
 * History budget and 'tool attachment' replay.
 *
 * The budget entry is a trap hit in practice: images once counted toward the 200k-character budget by
 * base64 length, so a 188KB image (250k base64 characters) would drop the whole history along with
 * the current question — 25 history entries gone. Now images count by piece in the equivalent; the
 * criterion is pinned here.
 */
export function budgetAndAttachTests() {
  const big = 'A'.repeat(400_000)
  const img = { id: 'img1', rel: 'docs/微积分/static/img1.png', name: '题.png', mime: 'image/png', bytes: 300_000 }
  const msgs: ConversationMessage[] = []
  for (let i = 0; i < 12; i++) {
    msgs.push({ id: 'u' + i, role: 'user', parts: [{ type: 'text', text: 'x'.repeat(1000) }], ts: NOW })
    msgs.push({ id: 'a' + i, role: 'assistant', parts: [{ type: 'text', text: 'y'.repeat(1000) }], ts: NOW })
  }
  msgs.push({ id: 'last', role: 'user', parts: [{ type: 'text', text: '这张截图里我哪里算错了' }], ts: NOW, images: [img] })
  const table = new Map([['img1', { mime: 'image/png', data: big }]])

  ok(budgetChars([textPart('ab'), imagePart('image/png', big)]) === 2 + 4400, '预算里图片按张数折当量，不按 base64 长度', budgetChars([textPart('ab'), imagePart('image/png', big)]))
  ok(contentChars([textPart('ab'), imagePart('image/png', big)]) === 2 + big.length, 'contentChars 仍是原始大小（两者用途不同）')
  const h = toChatHistory(msgs, table)
  ok(h.length === msgs.length, '一张 300KB 的图不再把历史清空', [msgs.length, h.length])
  ok(JSON.stringify(h).includes('这张截图里我哪里算错了'), '本次提问仍在上下文里')
  ok(h.reduce((sum, m) => sum + budgetChars(m.content), 0) <= 200_000, '按新预算算装得下')

  // Tool attachment: replays as one user message after the tool result, byte-identical across the two passes
  const shot = { id: PNG_UUID, rel: PNG_REL, name: '题图.png', mime: 'image/png', bytes: 4 }
  const conv: ConversationMessage[] = [
    {
      id: 'm1',
      role: 'assistant',
      ts: NOW,
      parts: [
        { type: 'text', text: '我看一下这张图' },
        { type: 'tool', id: 't1', name: 'execute', args: '{}', result: '图片已附在下一跳', ok: true, status: 'done', images: [shot] },
      ],
    },
  ]
  const shotTable = new Map([[PNG_UUID, { mime: 'image/png', data: 'AAAB' }]])
  const r1 = toChatHistory(conv, shotTable)
  const r2 = toChatHistory(conv, shotTable)
  ok(JSON.stringify(r1) === JSON.stringify(r2), '带图工具结果两次还原逐字节一致（前缀缓存的前提）')
  // Body and tool calls must go into **the same** assistant message (what the runtime actually sends is one content+tool_calls):
  // splitting into two messages earlier, whenever a turn said a line then called a tool, made the next history diverge from what was actually sent,
  // invalidating the server-side prefix caching wholesale — the very low cache hit rate came from this
  ok(r1.length === 3 && r1[0].role === 'assistant' && !!r1[0].tool_calls && typeof r1[0].content === 'string', '正文与工具调用并进同一条 assistant（与 runtime 实发一致）', r1.map((m) => m.role))
  ok(r1[1].role === 'tool' && r1[2].role === 'user', '图片还原成工具结果之后的 user 消息', r1.map((m) => m.role))
  const parts2 = r1[2].content
  ok(Array.isArray(parts2) && parts2[0].type === 'text' && parts2[0].text === TOOL_IMAGE_NOTE, '说明文字取自共享常量（与运行时一字不差）', parts2)
  ok(Array.isArray(parts2) && parts2[1].type === 'image' && parts2[1].data === 'AAAB', '图片片段带上了字节', parts2)
  const noBytes = toChatHistory(conv)
  ok(noBytes.length === 2 && noBytes.every((m) => m.role !== 'user'), '字节读不到时不挂那条消息，也不炸整轮请求', noBytes.map((m) => m.role))
  ok(MAX_TOOL_IMAGES >= 1, '一次最多挂几张图有上限')
}


