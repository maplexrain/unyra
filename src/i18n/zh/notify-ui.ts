/**
 * 中文词典分片（notify-ui.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
export default {
  'Reminders & notifications': '提醒与通知',
  'Agent message sound': '智能体消息提示音',
  'Play a sound when the agent page is in the background and you get a direct reply or a group mention.': '智能体页不在前台时，收到私聊回复或群里 @ 你的消息会响一声。',
  'On': '已开启',
  'Built-in tones are synthesized on the fly and take no disk space.': '内置音色现场合成，不占用磁盘。',
  'Bright': '清铃',
  'Custom audio': '自定义音频',
  'Supports mp3, wav, ogg, m4a, flac and similar formats': '支持 mp3 / wav / ogg / m4a / flac 等常见格式',
  'Remove custom audio': '移除自定义音频',
  'Choose file': '选择文件',
  'Preview custom sound': '试听自定义提示音',
  'Sound volume': '提示音音量',
  'When it plays': '什么时候会响',
  'Only when you are away from the agent page; it stays quiet while you are there.': '只在你不在智能体页时提醒；正看着智能体页不会重复响。',
  'Group chats only ring when an agent @mentions you in the message text.': '群聊只有 agent 在正文里 @ 你才会响，普通群消息不打扰。',
  'This preference is stored on this device only.': '提示音偏好只保存在这台设备，不影响其他电脑。',
  'Sound selected: {0}': '已选择提示音：{0}',
  'Cannot read this audio file: {0}': '这个音频文件读不了：{0}',
  'Choosing a local audio file is only available in the desktop app.': '网页版不能选择本地音频，请用桌面版',
  'Agents · {0} unread': '智能体 · {0} 条未读消息',
  '{0} unread messages': '{0} 条未读消息',
  'An agent is looking for you': '智能体正在找你',
  '{0}': '{0} 条',
  '{0} more senders': '还有 {0} 位发送者',
  '{0} unread agent messages': '{0} 条智能体未读消息',
  'Auto-translate pages when opened': '打开网页时自动翻译',
}
