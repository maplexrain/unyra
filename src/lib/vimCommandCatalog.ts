import PinyinModule from 'pinyin-match'

/**
 * The **master catalog** of Vim colon commands: both the autocomplete candidate list of
 * GlobalVimCommandBar and any future 'what commands exist' display draw from here. executeVimCommand
 * remains the only execution entry — here it only manages 'what exists, what it says', not 'how to run'.
 *
 * When adding a command, register its behavior in executeVimCommand (and registerVimExCommands) first,
 * then add a catalog line here; an entry changed only in the catalog but not execution becomes a dead
 * entry that 'lies in autocomplete'.
 */
export interface VimCommandInfo {
  /** Primary command name: autocomplete completes to it */
  cmd: string
  /** Alias (also participates in prefix matching; an alias match still completes to the primary name) */
  aliases?: string[]
  /** Display name (shown in the cheat-sheet) */
  name?: string
  /** One-line feature description (shown in the candidate list and cheat-sheet) */
  desc: string
  /** Example */
  example?: string
  /** Tags */
  tag?: string
  /** Category (default 'moji') */
  category?: 'moji' | 'motions' | 'editing' | 'visual' | 'search' | 'window' | 'advanced'
}

export const VIM_COMMANDS: readonly VimCommandInfo[] = [
  {
    cmd: 'w',
    name: '保存文档',
    desc: '保存当前文档 / 源码（:w! 强制保存）',
    category: 'moji',
    tag: '常用',
    example: ':w',
  },
  {
    cmd: 'sync',
    name: '手动同步文件',
    desc: '从磁盘重新载入当前文件（:sync! 丢弃未保存改动强制同步）',
    category: 'moji',
    tag: '常用',
    example: ':sync',
  },
  {
    cmd: 'q',
    name: '关闭页签',
    desc: '关闭当前页签（:q! 强制关闭不弹确认）',
    category: 'moji',
    tag: '常用',
    example: ':q',
  },
  {
    cmd: 'wq',
    name: '保存并关闭',
    desc: '保存并关闭当前页签',
    category: 'moji',
    tag: '常用',
    example: ':wq',
  },
  {
    cmd: 'x',
    aliases: ['xit'],
    name: '保存并退出',
    desc: '保存并关闭当前页签',
    category: 'moji',
    example: ':x',
  },
  {
    cmd: 'tabnew',
    aliases: ['tabe', 'tabedit', 'new'],
    name: '新建空白页签',
    desc: '新建空白文件页签',
    category: 'moji',
    tag: '专属',
    example: ':tabnew',
  },
  {
    cmd: 'terminal',
    aliases: ['term'],
    name: '终端控制台',
    desc: '打开终端控制台页签 (:terminal powershell/cmd/bash)',
    category: 'moji',
    tag: '专属',
    example: ':terminal powershell',
  },
  {
    cmd: 'focus',
    aliases: ['termfocus', 'tf'],
    name: '聚焦终端',
    desc: '在终端页签中让终端输入获得焦点',
    category: 'moji',
    tag: '专属',
    example: ':focus',
  },
  {
    cmd: 'tabclose',
    aliases: ['tabc'],
    name: '关闭页签',
    desc: '关闭当前页签（:tabc! 强制）',
    category: 'moji',
    example: ':tabclose',
  },
  {
    cmd: 'tabonly',
    aliases: ['tabo'],
    name: '关闭其他页签',
    desc: '关闭其他页签；未保存的自动跳过，:tabo! 才强制',
    category: 'moji',
    tag: '专属',
    example: ':tabo',
  },
  {
    cmd: 'tabnext',
    aliases: ['tabn', 'bnext', 'bn'],
    name: '下一个页签',
    desc: '切换到下一个页签',
    category: 'moji',
    example: ':tabn',
  },
  {
    cmd: 'tabprevious',
    aliases: ['tabp', 'bprev', 'bp'],
    name: '上一个页签',
    desc: '切换到上一个页签',
    category: 'moji',
    example: ':tabp',
  },
  {
    cmd: 'bdelete',
    aliases: ['bd'],
    name: '关闭缓冲页签',
    desc: '关闭当前缓冲页签（:bd! 强制）',
    category: 'moji',
    example: ':bd',
  },
  {
    cmd: 'split',
    aliases: ['sp'],
    name: '上下分栏预览',
    desc: '展开分栏实时预览（上下分栏，与 :preview 相同）',
    category: 'moji',
    tag: '专属',
    example: ':sp',
  },
  {
    cmd: 'vsplit',
    aliases: ['vs'],
    name: '左右分栏预览',
    desc: '展开分栏实时预览（左右分栏，与 :preview 相同）',
    category: 'moji',
    tag: '专属',
    example: ':vs',
  },
  {
    cmd: 'only',
    aliases: ['on'],
    name: '仅留编辑栏',
    desc: '收起分栏预览，只留编辑栏',
    category: 'moji',
    example: ':only',
  },
  {
    cmd: 'preview',
    name: '切换分栏实时预览',
    desc: '切换分栏实时预览；带 switch 参数对调编辑与预览两列',
    category: 'moji',
    tag: '专属',
    example: ':preview switch',
  },
  {
    cmd: 'resources',
    aliases: ['res'],
    name: '切换资源管理器',
    desc: '切换左侧资源管理器窄条 ↔ 完整栏',
    category: 'moji',
    tag: '专属',
    example: ':resources',
  },
  {
    cmd: 'focus',
    aliases: ['fo'],
    name: '聚焦编辑器',
    desc: '把焦点还给编辑器（编辑页面；其它页面没有可聚焦的编辑器）',
    category: 'moji',
    example: ':focus',
  },
  {
    cmd: 'agent',
    aliases: ['ag'],
    name: '呼叫导师 / 提问',
    desc: '呼出 / 收起导师栏；带文字则直接把消息发给导师',
    category: 'moji',
    tag: '专属',
    example: ':agent 请帮我梳理大纲',
  },
  {
    cmd: 'center',
    aliases: ['ce', 'zz'],
    name: '光标行垂直居中',
    desc: '光标所在行垂直居中（平滑校正滚动）',
    category: 'moji',
    example: ':center',
  },
  {
    cmd: 'fold',
    name: '折叠当前代码块',
    desc: '折叠当前代码块（对应快捷键 Ctrl-）',
    category: 'moji',
    example: ':fold',
  },
  {
    cmd: 'unfold',
    name: '展开当前代码块',
    desc: '展开当前代码块（对应快捷键 Ctrl=）',
    category: 'moji',
    example: ':unfold',
  },
  {
    cmd: 'foldall',
    name: '折叠所有代码块',
    desc: '折叠所有代码块',
    category: 'moji',
    example: ':foldall',
  },
  {
    cmd: 'unfoldall',
    name: '展开所有代码块',
    desc: '展开所有代码块',
    category: 'moji',
    example: ':unfoldall',
  },
  {
    cmd: 'find',
    name: '查找面板',
    desc: '呼起查找面板',
    category: 'moji',
    example: ':find',
  },
  {
    cmd: 'replace',
    name: '替换面板',
    desc: '呼起替换面板',
    category: 'moji',
    example: ':replace',
  },
  {
    cmd: 'cheat',
    aliases: ['ch', 'vim'],
    name: 'Vim 命令大全',
    desc: '打开 Vim 命令大全页签',
    category: 'moji',
    tag: '专属',
    example: ':cheat',
  },
  {
    cmd: 'edit',
    aliases: ['e'],
    name: '切换为编辑模式',
    desc: '将当前页面从浏览转为编辑模式（如果内容可编辑）',
    category: 'moji',
    tag: '专属',
    example: ':edit',
  },
  {
    cmd: 'view',
    aliases: ['read', 'browse', 'noedit'],
    name: '切换为浏览模式',
    desc: '将当前页面从编辑模式切换到浏览模式（如果支持预览）',
    category: 'moji',
    tag: '专属',
    example: ':view',
  },
  {
    cmd: 'wrap',
    name: '开启自动换行',
    desc: '开启编辑区域代码与文本自动换行',
    category: 'moji',
    tag: '专属',
    example: ':wrap',
  },
  {
    cmd: 'nowrap',
    name: '关闭自动换行',
    desc: '关闭编辑区域自动换行，长行水平延伸',
    category: 'moji',
    tag: '专属',
    example: ':nowrap',
  },
  {
    cmd: 'browser',
    aliases: ['web'],
    name: '打开浏览器页签',
    desc: '打开一个新的浏览器页签，可携带 URL 参数',
    category: 'moji',
    tag: '专属',
    example: ':browser https://github.com',
  },
  {
    cmd: 'open',
    aliases: ['o'],
    name: '打开目标',
    desc: '打开当前目标下的文件/页签/窗口（支持拼音匹配）',
    category: 'moji',
    tag: '专属',
    example: ':open cx',
  },
  {
    cmd: 'calc',
    aliases: ['calculator'],
    name: '计算器',
    desc: '打开或关闭悬浮计算器（支持标准/科学/程序员模式）',
    category: 'moji',
    tag: '专属',
    example: ':calc scientific',
  },
  {
    cmd: 'mark',
    name: '标记选中文本',
    desc: '标记当前选中的文字（高亮马克笔标记，可切换消除）',
    category: 'visual',
    tag: '选区',
    example: ':mark',
  },
  {
    cmd: 'comment',
    aliases: ['note'],
    name: '注解选中文本',
    desc: '对当前选中的文字打开注解输入卡片，支持 Markdown 与样式设置',
    category: 'visual',
    tag: '选区',
    example: ':comment',
  },
  {
    cmd: 'know',
    aliases: ['understand'],
    name: '了解选中文本',
    desc: '让 Agent 对选中的文字进行释义并存入目标级释义，整门目标共用引用',
    category: 'visual',
    tag: '选区',
    example: ':know',
  },
  {
    cmd: 'study',
    aliases: ['learn'],
    name: '深入学习选中文本',
    desc: '根据选中的文字在大纲下发起新的子目标创建并开启导师讲解',
    category: 'visual',
    tag: '选区',
    example: ':study',
  },
  {
    cmd: 'ask',
    name: '询问选中文本',
    desc: '将选中的文字作为上下文向 Agent 提问（支持直接跟随提问内容）',
    category: 'visual',
    tag: '选区',
    example: ':ask 这句话怎么理解？',
  },
  {
    cmd: 'help',
    aliases: ['h'],
    name: '帮助提示',
    desc: '显示常用命令帮助提示',
    category: 'moji',
    example: ':help',
  },
]

/**
 * Prefix and pinyin match against the input's **first token** (command name, may carry `!`, leading
 * colon `:` allowed). Entries matched by alias are deduplicated and still presented under the primary
 * name; empty input or `:` alone shows the full command candidate list.
 */
export function matchVimCommands(input: string): VimCommandInfo[] {
  const raw = input.trim()
  const clean = raw.startsWith(':') ? raw.slice(1).trim() : raw
  const first = clean.split(/\s+/)[0] ?? ''
  if (!first) return [...VIM_COMMANDS]

  const lower = first.toLowerCase()
  const bare = lower.endsWith('!') ? lower.slice(0, -1) : lower
  if (!bare) return [...VIM_COMMANDS]

  const seen = new Set<string>()
  const exactHits: VimCommandInfo[] = []
  const fuzzyHits: VimCommandInfo[] = []

  for (const c of VIM_COMMANDS) {
    if (seen.has(c.cmd)) continue
    const isCmdPrefix = c.cmd.toLowerCase().startsWith(bare)
    const isAliasPrefix = (c.aliases ?? []).some((a) => a.toLowerCase().startsWith(bare))
    if (isCmdPrefix || isAliasPrefix) {
      seen.add(c.cmd)
      exactHits.push(c)
      continue
    }

    const nameMatch = c.name ? PinyinModule.match(c.name, bare) : false
    const descMatch = c.desc ? PinyinModule.match(c.desc, bare) : false
    if (nameMatch || descMatch) {
      seen.add(c.cmd)
      fuzzyHits.push(c)
    }
  }

  exactHits.sort((a, b) => a.cmd.localeCompare(b.cmd))
  fuzzyHits.sort((a, b) => a.cmd.localeCompare(b.cmd))
  return [...exactHits, ...fuzzyHits]
}
