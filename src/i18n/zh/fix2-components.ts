/**
 * 修正分片（fix2-components）：components 分区第二轮审计补翻的界面文案。
 * 键是英文原文，值是中文；本分片在聚合入口最后展开，故其值优先。
 */
const fix: Record<string, string> = {
  // Structure / explorer kind labels
  'Untitled classroom': '未命名课堂',
  'Static resources': '静态资源',
  'Skill': '技能',
  'Word': '词',
  'Word document': 'Word 文档',
  'Sentence': '句',
  'No stroke': '无描边',
  'Not connected': '未接入',
  'Untitled file': '未命名文件',

  // Formatting notes
  'This type': '该类型',
  '{0}: formatting is not supported yet': '{0}：暂不支持格式化',
  'Formatting failed': '格式化失败',
  'Content changed during formatting; cancelled': '格式化期间内容有变化，已取消',
  'Already up to date': '已是最新格式',

  // Classroom resource dock
  'Courseware attachment': '课件附件',
  'Courseware file': '配套文件',
  'Related document': '关联文档',
  'Quiz exam': '随堂考试',

  // Vim status messages (visible in the status / command bar)
  '[No active tab]': '[当前无活动页签]',
  '[Current page content is not editable]': '[当前页面内容不可编辑]',
  '[Already in edit mode]': '[当前已是编辑模式]',
  '[Switched to edit mode]': '[已切换至编辑模式]',
  '[Cannot switch view]': '[无法切换视图]',
  '[Current page does not support browse mode]': '[当前页面不支持浏览模式]',
  '[Already in browse mode]': '[当前已是浏览模式]',
  '[Switched to browse mode]': '[已切换至浏览模式]',
  '[Select text before using :mark]': '[请先划选文字后再使用 :mark]',
  '[Mark removed for "{0}"]': '[已取消「{0}」的标记]',
  '[Marked "{0}"]': '[已标记「{0}」]',
  '[Select text before using :comment]': '[请先划选文字后再使用 :comment]',
  '[No body text to gloss in this tab]': '[当前页签没有可写释义的正文]',
  '[Glossary panel opened for "{0}"]': '[打开「{0}」的释义面板]',
  '[Select text before using :know]': '[请先划选文字后再使用 :know]',
  '[AI asked to gloss "{0}"]': '[已请 AI 释义「{0}」]',
  '[Select text before using :study]': '[请先划选文字后再使用 :study]',
  '[Deep learning started for "{0}"]': '[已发起「{0}」深入学习]',
  '[Select text before using :ask]': '[请先划选文字后再使用 :ask]',
  '[Asked tutor: {0}]': '[已向导师提问: {0}]',
  '[Tutor ask window opened]': '[已打开导师提问窗口]',

  // Sound preset hints
  'Crisp two-tone; least easy to miss': '清亮双音，最不容易漏听',
  'Long with a tail, like an old wall clock': '悠长有尾音，像老式座钟',
  'Three short taps, audible across a room': '三连短促，隔着房间也听得见',
  'Low and gentle onset, unobtrusive in quiet settings': '低音慢起，安静环境不惊扰',

  // Node operation errors
  'Note node has been deleted; to rename a file node, edit its title directly': '笔记节点已删除；文件节点改名请直接改节点标题',
  'This node no longer exists': '这个节点已经不在了',
  'Node title cannot be empty': '节点标题不能为空',
  'This folder node no longer exists': '这个目录节点已经不在了',

  // Agent panel empty-state copy
  'Ask questions about the current concept on the fly, work through derivations, or draft notes': '针对当前知识点随思提问、拆解推导或生成笔记',
  'Explain this concept with plain examples': '用直白的例子解释这个概念',
  'Help me outline the key points and save them to notes': '帮我梳理要点并整理进笔记',
  'Draft a quick quiz on the hard parts': '针对难点出一道随堂小测验',
  'I only coordinate: tell me your request and I dispatch it to the right agent or work and track delivery; I do not handle the task myself.': '我只做调度：把需求说给我，我分派给合适的 Agent 或 work，并跟踪到交付；具体任务不由我处理。',

  // Mark / gloss actions
  'Write explanation': '写释义',

  // Misc
  'Handwritten answer image': '手写答案图片',
  'Support "Unyra"': '支持「归一 unyra」',

  // Link delivery problems
  'Only http(s) links are supported': '只支持 http(s) 链接',
  'Invalid link format': '链接格式不合法',
  'This file no longer exists on disk': '磁盘上已找不到这个文件',

  // File / PDF node toasts
  'A node cannot be created on this page yet': '当前页面还不能创建节点',
  'Annotation updated': '已更新注解',
  'This entry was deleted': '已删除这一条',
  'This file node has no readable local path': '这个文件节点没有可读取的本地路径',
  'Failed to read file': '读取文件失败',

  // Group body empty state
  'Drag regular nodes in': '把普通节点拖进来',
  'Visual grouping only; parent-child links and edges stay untouched': '仅做视觉分组；父子关系与连线保持不变',

  // Terminal
  'Unknown path': '未知路径',
  '{0} is running · press Ctrl+C to interrupt': '{0} 正在运行 · 按 Ctrl+C 中断',
  'Failed to create subprocess task': '无法创建子进程任务',
  'Failed to start process': '启动进程失败',

  // Screenshot / preview / dialog
  'Shift to switch mode': 'Shift 切换模式',
  'Ctrl+C to copy': 'Ctrl+C 复制',
  'Live preview': '实时预览',
  'Time remaining': '剩余时间',
  'LAN direct connection QR code': '局域网直连二维码',
  'MP4 video': 'MP4 视频',
  'WebM video': 'WebM 视频',
  'Classroom video': '课堂视频',

  // Command-bar shortcut guide
  'Complete': '补全',
  'Execute': '执行',

  // Browse vim status toasts
  '[Match {0}/{1}{2}]': '[匹配 {0}/{1}{2}]',
  ' [Wrapped to first item]': ' [回绕至首项]',
  ' [Wrapped to last item]': ' [回绕至末项]',
  '[No match found: {0}]': '[未找到匹配项: {0}]',
  '-- Normal mode (NORMAL) --': '-- 普通模式 (NORMAL) --',
  '-- Search highlight cleared --': '-- 已清除搜索高亮 --',
  '[Current line copied to system clipboard]': '[已复制当前行到系统剪贴板]',
  '[Current line copied]': '[已复制当前行]',
  '-- Visual mode (VISUAL) --': '-- 可视模式 (VISUAL) --',
  '-- Visual line mode (VISUAL LINE) --': '-- 可视行模式 (VISUAL LINE) --',
  '[Copied to system clipboard]': '[已复制到系统剪贴板]',
  '[Copied]': '[已复制]',
  'Browsing mode (read-only): enter :edit to switch to edit mode': '当前处于浏览模式（只读），可输入 :edit 切换至编辑模式',

  // Ask bubble statuses
  '✅ Submitted': '✅ 已提交',
  '⌛ Expired': '⌛ 已失效',
  'Just a few things to confirm first': '想先确认几件事',

  // OCR mode labels
  'Layout recognition': '版面识别',
  'Quick recognition': '快速识别',
  'GPU (Vulkan)': 'GPU（Vulkan）',
  'PaddleOCR-VL-1.8': 'PaddleOCR-VL-1.8',

  // Gloss panel primary/current buttons
  'Set as primary explanation': '设为第一释义',
  'Set as current explanation': '设为当前释义',
  'Already the primary explanation': '已是第一释义',
  'Already the current explanation': '已是当前释义',
  'Global explanation · {0}': '全局释义 · {0}',

  // Selection empty-mark hint
  'Marked; hover over it to write an explanation': '已标记，鼠标移上去可以写释义',

  // User avatar fallback
  'Unnamed user': '未命名用户',
}

export default fix
