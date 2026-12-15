import { VIM_COMMANDS } from '../../../lib/vimCommandCatalog'

export interface VimCommandItem {
  id: string
  keys: string[]
  name: string
  desc: string
  category: 'moji' | 'motions' | 'editing' | 'visual' | 'search' | 'window' | 'advanced'
  example?: string
  tag?: string
}

export interface VimCategory {
  id: 'all' | 'moji' | 'motions' | 'editing' | 'visual' | 'search' | 'window' | 'advanced'
  label: string
  icon?: string
}

export const VIM_CATEGORIES: VimCategory[] = [
  { id: 'all', label: '全部命令' },
  { id: 'moji', label: 'MOJI 专属' },
  { id: 'motions', label: '光标身法' },
  { id: 'editing', label: '编辑与文本对象' },
  { id: 'visual', label: '可视模式' },
  { id: 'search', label: '查找与替换' },
  { id: 'window', label: '分屏与页签' },
  { id: 'advanced', label: '高阶技巧' },
]

/** Derive the MOJI-specific colon command list automatically from the vimCommandCatalog single source of truth; a unified registry avoids drift between copies */
const CATALOG_MOJI_COMMANDS: VimCommandItem[] = VIM_COMMANDS.map((cmd) => ({
  id: `moji-${cmd.cmd}`,
  keys: [`:${cmd.cmd}`, ...(cmd.aliases ? cmd.aliases.map((a) => `:${a}`) : [])],
  name: cmd.name ?? cmd.cmd,
  desc: cmd.desc,
  category: 'moji',
  example: cmd.example ?? `:${cmd.cmd}`,
  tag: cmd.tag ?? '专属',
}))

export const VIM_COMMANDS_DATA: VimCommandItem[] = [
  // --- 1. MOJI-specific commands (auto-derived from the vimCommandCatalog single source of truth) ---
  ...CATALOG_MOJI_COMMANDS,
  {
    id: 'moji-fold-keys',
    keys: ['za', 'zo', 'zc', 'zM', 'zR'],
    name: '代码与作用域折叠',
    desc: 'za 切换当前块折叠，zc 折叠当前作用域，zo 展开当前作用域，zM 折叠全部，zR 展开全部。',
    category: 'moji',
    tag: '专属',
    example: '光标处于函数或列表时按 za',
  },

  // --- 2. Cursor motions and movement (Motions) ---
  {
    id: 'mot-hjkl',
    keys: ['h', 'j', 'k', 'l'],
    name: '基本方向移动',
    desc: 'h 向左、j 向下、k 向上、l 向右。手指无需离开主键盘区，最高效的基础身法。',
    category: 'motions',
    tag: '基础',
    example: '3j 代表直接向下移动 3 行',
  },
  {
    id: 'mot-words',
    keys: ['w', 'b', 'e', 'ge'],
    name: '单词级跳跃',
    desc: 'w 跳到下个单词词首，b 跳到前一个单词词首，e 跳到当前或下个单词词尾，ge 跳到前一单词词尾。',
    category: 'motions',
    example: '2w 跳过两个单词',
  },
  {
    id: 'mot-big-words',
    keys: ['W', 'B', 'E'],
    name: '空白分隔大单词跳跃',
    desc: '按大写移动，只以空格或换行作为词边界，忽略标点符号直接跨越大段标识符。',
    category: 'motions',
    example: 'W 跳到下个以空格分开的字符串首',
  },
  {
    id: 'mot-line-head-tail',
    keys: ['0', '^', '$'],
    name: '行首与行尾跳跃',
    desc: '0 跳到行首第一列，^ 跳到行首第一个非空白字符，$ 跳到行尾最后一个字符。',
    category: 'motions',
    example: '^ 直接跳到缩进后的第一个代码字符',
  },
  {
    id: 'mot-doc-jump',
    keys: ['gg', 'G', ':{num}'],
    name: '文档首尾与指定行',
    desc: 'gg 跳到文档第一行，G 跳到文档最后一行，输入 :42 或 42G 直接跳到第 42 行。',
    category: 'motions',
    example: 'gg 回到顶部，G 直达文末',
  },
  {
    id: 'mot-find-char',
    keys: ['f{char}', 'F{char}', 't{char}', 'T{char}'],
    name: '行内字符查找',
    desc: 'f 向后找字符并落在其上，F 向前找；t 落在目标字符前一格；按 ; 重复上次查找，按 , 反向重复。',
    category: 'motions',
    example: 'f" 瞬间定位到本行下一个双引号',
  },
  {
    id: 'mot-bracket-jump',
    keys: ['%'],
    name: '括号配对飞跃',
    desc: '光标在 ()、[]、{} 上时，按 % 瞬间跳跃到其相匹配的闭合或开启括号处。',
    category: 'motions',
    example: '在函数的大括号上按 % 找到对应的结尾括号',
  },
  {
    id: 'mot-scroll',
    keys: ['Ctrl+d', 'Ctrl+u', 'Ctrl+f', 'Ctrl+b'],
    name: '页面翻滚',
    desc: 'Ctrl+d 向下翻半屏，Ctrl+u 向上翻半屏；Ctrl+f 向下翻整屏，Ctrl+b 向上翻整屏。',
    category: 'motions',
    example: '阅读长文档时连续按 Ctrl+d 平滑快速下移',
  },
  {
    id: 'mot-hml',
    keys: ['H', 'M', 'L'],
    name: '视口三大锚点跳跃',
    desc: 'H (High) 移动到视口顶部第一行，M (Middle) 移动到视口正中行，L (Low) 移动到视口末尾行。',
    category: 'motions',
    example: '按 M 光标瞬间出现在屏幕正中央',
  },

  // --- 3. Editing and text objects (Editing & Text Objects) ---
  {
    id: 'edit-insert',
    keys: ['i', 'a', 'I', 'A', 'o', 'O'],
    name: '进入插入模式',
    desc: 'i 当前光标前插入，a 光标后插入，I 行首插入，A 行尾插入，o 下方新开一行，O 上方新开一行。',
    category: 'editing',
    tag: '基础',
    example: 'A 在行尾快速追加内容',
  },
  {
    id: 'edit-text-objects',
    keys: ['ciw', 'diw', 'yiw', 'caw', 'daw'],
    name: '单词文本对象 (iw / aw)',
    desc: 'ciw (change inner word) 斩掉当前单词并进入插入模式；diw 仅删除；yiw 复制当前单词；aw 包含空格。',
    category: 'editing',
    tag: '核心神技',
    example: '修改任意单词只需停在单词上敲 ciw',
  },
  {
    id: 'edit-quotes-brackets',
    keys: ['ci"', 'ca"', "ci'", 'ci(', 'ci[', 'ci{'],
    name: '引号与括号文本对象',
    desc: 'ci" 修改双引号内的内容，ca" 修改双引号连同引号本身；ci( 修改小括号内的全部参数。',
    category: 'editing',
    tag: '高频',
    example: '在 "hello world" 中按 ci" 即可重新录入字符串内容',
  },
  {
    id: 'edit-line-ops',
    keys: ['dd', 'yy', 'cc', 'D', 'C'],
    name: '整行操作',
    desc: 'dd 剪切整行，yy 复制整行，cc 清空整行并进入插入模式，D 删除至行尾，C 修改至行尾。',
    category: 'editing',
    example: '连续敲 3dd 删除接下来 3 行',
  },
  {
    id: 'edit-paste',
    keys: ['p', 'P'],
    name: '粘贴剪切板',
    desc: 'p 在当前光标后（或当前行下方）粘贴，P 在当前光标前（或当前行上方）粘贴。',
    category: 'editing',
    example: 'yy 复制一行，移动后敲 p 粘贴出来',
  },
  {
    id: 'edit-char',
    keys: ['x', 's', 'r{char}', 'R'],
    name: '字符级操作与覆盖',
    desc: 'x 删除当前字符，s 删除当前字符并进入插入，r 替换单字符无需退出普通模式，R 进入连续覆盖模式。',
    category: 'editing',
    example: 'r; 快速把光标下的错字改成分号',
  },
  {
    id: 'edit-undo-redo',
    keys: ['u', 'Ctrl+r'],
    name: '撤销与重做',
    desc: 'u 撤销上一步操作（持久化至本地磁盘），Ctrl+r 重新执行撤销的历史改动。',
    category: 'editing',
    tag: '常用',
    example: '敲错直接按 u 复原',
  },
  {
    id: 'edit-dot',
    keys: ['.'],
    name: '点号（重复上次编辑）',
    desc: 'Vim 威力最大招式：重复上一次所做的修改动作（如配合 ciw 或 dd 进行批量点杀）。',
    category: 'editing',
    tag: '神技',
    example: '做完一次修改后，按 n 找到下个位置敲 . 重复',
  },
  {
    id: 'edit-indent',
    keys: ['>>', '<<', '>i{', '<i{'],
    name: '快速缩进与反缩进',
    desc: '>> 当前行向右缩进一档，<< 向左退回一档；>i{ 对整个大括号块进行向右缩进。',
    category: 'editing',
    example: '选区或行内按 >> 调整缩进',
  },
  {
    id: 'edit-case',
    keys: ['~', 'gU', 'gu'],
    name: '大小写切换',
    desc: '~ 切换当前字符大小写并前进，gUiw 把当前单词全变大写，guiw 把当前单词全变小写。',
    category: 'editing',
    example: 'gUiw 将变量名快速全大写',
  },

  // --- 4. Visual mode (Visual Mode) ---
  {
    id: 'vis-char',
    keys: ['v'],
    name: '字符可视模式',
    desc: '以字符为单位进行连续自由高亮选区，配合 hjkl 或 web 移动。',
    category: 'visual',
    example: 'v 配合 e 选中当前词到词尾',
  },
  {
    id: 'vis-line',
    keys: ['V'],
    name: '行可视模式',
    desc: '以整行为单位进行选区，上下一动即可选中一整行或多行代码。',
    category: 'visual',
    example: 'V 选一行，按 2j 再选中下两行，按 d 斩除',
  },
  {
    id: 'vis-block',
    keys: ['Ctrl+v'],
    name: '列块可视模式',
    desc: '矩形列块选择，按 I 或 A 可在选中的所有行前批量同时插入注释符号或前缀。',
    category: 'visual',
    tag: '高阶',
    example: 'Ctrl+v 选中三行首列，按 I// + Esc 批量注释',
  },
  {
    id: 'vis-reselect',
    keys: ['gv'],
    name: '重新激活上次选区',
    desc: '快速重新选中上一次在可视模式下高亮过的代码范围。',
    category: 'visual',
    example: '复制完选区后按 gv 可以继续对其执行其他操作',
  },
  {
    id: 'vis-swap-head',
    keys: ['o'],
    name: '选区首尾切换焦点',
    desc: '在可视模式下按 o，光标在选区头部与尾部之间对调，方便扩展选区的另一端。',
    category: 'visual',
    example: '按 o 跳到选区顶部微调选区起点',
  },

  // --- 5. Search and replace (Search & Replace) ---
  {
    id: 'sch-find',
    keys: ['/{pattern}', '?{pattern}'],
    name: '正则搜索',
    desc: '/ 向前搜索关键词或正则表达式，? 反向搜索；支持输入高亮与精准词边界。',
    category: 'search',
    tag: '常用',
    example: '/export 查找当前文件所有 export 声明',
  },
  {
    id: 'sch-next-prev',
    keys: ['n', 'N'],
    name: '下一处 / 上一处匹配',
    desc: 'n 顺着搜索方向跳到下一个匹配点，N 反向跳到上一个匹配点。',
    category: 'search',
    example: '搜索后按 n 快速逐个查看匹配行',
  },
  {
    id: 'sch-current-word',
    keys: ['*', '#'],
    name: '极速搜光标所在词',
    desc: '* 瞬间搜索光标下完整的当前单词，# 反向搜索，无需手动键入词名。',
    category: 'search',
    tag: '高频',
    example: '停在函数名上按 * 即可查出该函数在本文件所有调用点',
  },
  {
    id: 'sch-replace-all',
    keys: [':%s/{old}/{new}/g'],
    name: '全局正则替换',
    desc: '对全文范围执行正则查找与替换，将所有 old 替换为 new。',
    category: 'search',
    tag: '常用',
    example: ':%s/foo/bar/g',
  },
  {
    id: 'sch-replace-confirm',
    keys: [':%s/{old}/{new}/gc'],
    name: '交互式确认替换',
    desc: '全文替换并在每一个匹配处逐一询问确认（y 确认，n 跳过，a 全部替换，q 退出）。',
    category: 'search',
    example: ':%s/var/const/gc',
  },

  // --- 6. Split panes and tab scheduling (Window & Tab) ---
  {
    id: 'win-sp-vs',
    keys: [':sp', ':vs'],
    name: '水平与垂直分屏',
    desc: ':sp 水平拆分当前视图，:vs 垂直拆分并排视图。',
    category: 'window',
    example: ':vs',
  },
  {
    id: 'win-close',
    keys: [':q', ':q!'],
    name: '关闭分屏 / 关闭当前页签',
    desc: '关闭当前聚焦的工作格或页签。',
    category: 'window',
    example: ':q',
  },
  {
    id: 'win-tabo',
    keys: [':tabo'],
    name: '仅保留当前页签',
    desc: '快速关闭其余所有打开的非固定页签，保持桌面干净清爽；有未保存改动的页签会自动跳过（:tabo! 强制全部关闭）。',
    category: 'window',
    example: ':tabo',
  },
  {
    id: 'win-tabnew',
    keys: [':tabnew'],
    name: '新建空白工作区页签',
    desc: '新开一个空白文本页签供随意记录。',
    category: 'window',
    example: ':tabnew',
  },

  // --- 7. Advanced techniques (Advanced) ---
  {
    id: 'adv-marks',
    keys: ['m{a-z}', "'{a-z}", '`{a-z}'],
    name: '行标记与精准书签',
    desc: 'ma 在当前行埋下一个名为 a 的标记；\'a 跳回该行首，`a 精准跳回标记所在行列。',
    category: 'advanced',
    example: 'ma 标记当前位置，离开修改其他处后按 \'a 瞬间回航',
  },
  {
    id: 'adv-jump-back',
    keys: ["''", '``', 'Ctrl+o', 'Ctrl+i'],
    name: '跳转历史回航',
    desc: "'' 或 `` 跳回上一次大幅度跳转前的坐标；Ctrl+o 后退到旧位置，Ctrl+i 前进到新位置。",
    category: 'advanced',
    tag: '高阶',
    example: '按 G 跳到文末后，按 \'\' 瞬间飞回原先阅读处',
  },
  {
    id: 'adv-join',
    keys: ['J'],
    name: '合并下一行',
    desc: '将下一行文字连接至当前行尾部，并自动补足一个空格。',
    category: 'advanced',
    example: '排版断行文本时敲 J 一键合并',
  },
  {
    id: 'adv-number',
    keys: ['Ctrl+a', 'Ctrl+x'],
    name: '数字增减',
    desc: 'Ctrl+a 将光标所在（或紧邻）的数字 +1，Ctrl+x 将数字 -1。',
    category: 'advanced',
    example: '光标在 100 上按 Ctrl+a 变成 101',
  },
]
