/**
 * `@user` in a bubble: the prompt-level placeholder must be recognized and displayed as the real
 * nickname, in every locale.
 */
import { describe, expect, it } from 'vitest'
import { bubbleMarkdownSource, MENTION_SCHEME } from '../src/lib/bubbleMarkdown'
import { userMentionLabels, userMentionNames } from '../src/components/agent/panel/mentionNames'

const NAME = '麦克斯韦'

describe('气泡内的 @user 提及', () => {
  it('识别占位符并换成真实昵称，链接目标仍是原名', () => {
    const src = bubbleMarkdownSource('@user 看下这页', userMentionNames(NAME), userMentionLabels(NAME))
    expect(src).toContain(`[@${NAME}](${MENTION_SCHEME}${encodeURIComponent('user')})`)
    expect(src).not.toContain('@user ')
  })

  it('大小写两种写法都认（提示词里两种都出现过）', () => {
    const names = userMentionNames(NAME)
    const labels = userMentionLabels(NAME)
    expect(bubbleMarkdownSource('@User 你好', names, labels)).toContain(`[@${NAME}]`)
    expect(bubbleMarkdownSource('@user 你好', names, labels)).toContain(`[@${NAME}]`)
  })

  it('后面没有空格的不算提及，原样保留', () => {
    const src = bubbleMarkdownSource('@username 不是提及', userMentionNames(NAME), userMentionLabels(NAME))
    expect(src).toContain('@username')
  })
})