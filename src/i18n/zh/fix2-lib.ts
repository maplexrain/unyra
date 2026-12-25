/**
 * i18n reverse-flip entries for the src/lib / src/syntax / src/generated partition.
 *
 * Convention (mirroring the rest of the zh dictionaries): the source literal in
 * TypeScript/TSX is the English key; this map supplies the Chinese value. Only keys
 * not already covered by other zh slices are listed here.
 */

const dict: Record<string, string> = {
  // ---- component block registry ----
  'Externally registered component': '外部登记的组件',
  'External component content': '外部组件内容',
  'Component tag must not be empty': '组件 tag 不能为空',
  'Cannot overwrite built-in component: {0}': '不能覆盖内置组件：{0}',
  'Missing component id': '缺少组件 id',
  'Built-in components cannot be modified directly': '内置组件不允许直接修改',
  'External component not found: {0}': '找不到外部组件：{0}',
  'This component uses a React component; pass source (TSX source) directly when updating':
    '该组件使用 React 组件；更新时请直接传入源码（TSX 源码）',
  'Built-in components cannot be deleted': '内置组件不允许删除',

  // ---- LaTeX / Typst empty states ----
  'Empty document.': '空文档。',
  '(No headings to list)': '（没有可列出的标题）',
  'Empty document': '空文档',

  // ---- TTS adapters ----
  'Audio decode playback failed': '音频解码播放失败',
  'Web Speech API is not supported in this environment': '当前环境不支持 Web Speech API',
  'System native speech (Web Speech)': '系统原生语音（Web Speech）',
  'Calls the OS built-in speech synthesis engine: zero traffic, zero setup, works out of the box.':
    '调用操作系统内置语音合成引擎：零流量、零门槛免配置，开箱即用。',

  // ---- Vim open targets ----
  'Study document · {0}': '教学文档 · {0}',
  'Exam record · {0}': '考试记录 · {0}',
  'Super document · {0}': '超级文档 · {0}',
  'Detached super document': '游离超级文档',
  'File · {0}': '文件 · {0}',
  'Local file · {0}': '本地文件 · {0}',
  'System settings': '系统设置',
  'Appearance, shortcuts, and model settings': '外观、快捷键与模型设置',
  'Settings tab': '设置页签',
  'Model usage statistics': '模型用量统计',
  'Token usage and call statistics': 'Token 用量与调用统计',
  'Usage tab': '用量页签',
  'Command console and controlled process runner': '命令控制台与受控进程运行器',
  'Terminal tab': '终端页签',
  'User tab': '用户页签',
  'Switch between users, edit profile, and personal preferences': '切换用户、编辑个人资料与偏好设置',
  'Start: {0}': '开始：{0}',
  'Open in the standalone exam window · {0}': '在独立试卷窗口中打开 · {0}',
  'Exam window': '试卷窗口',
  'Start a new exam': '开始一份新试卷',
  'Generate quiz questions for the current goal and enter the exam room':
    '为当前目标生成测验题目并进入考试界面',
  'New video study': '新建视频学习',
  'Open a video study tab': '打开一个视频学习页签',

  // ---- Vim executor / command notices ----
  '[Saved]': '[已保存]',
  '[Save failed]': '[保存失败]',
  '[Syncing (forced)…]': '[正在强制同步…]',
  '[Syncing…]': '[正在同步…]',
  '[Sync is not supported for the current file]': '[当前文件不支持同步]',
  '[Synced]': '[已同步]',
  '[Not synced]': '[未同步]',
  '[Sync failed]': '[同步失败]',
  '[New blank file]': '[新建空白文件]',
  '[New tabs are not supported in the current environment]': '[当前环境不支持新建页签]',
  '[Terminal opened{0}]': '[已打开终端{0}]',
  '[Terminal opened]': '[已打开终端]',
  '[Opening a terminal is not supported in the current environment]': '[当前环境不支持打开终端]',
  '[No active terminal in the current environment]': '[当前环境没有活动终端]',
  '[No active terminal in the current tab]': '[当前页签没有活动终端]',
  '[Terminal focused]': '[终端已获得焦点]',
  '[Calculator opened ({0})]': '[已打开计算器（{0}）]',
  '[Calculator opened]': '[已打开计算器]',
  '[Calculator closed]': '[已关闭计算器]',
  '[Other tabs closed]': '[已关闭其他页签]',
  '[Close other tabs]': '[关闭其他页签]',
  '[Next tab]': '[下一页签]',
  '[Previous tab]': '[上一页签]',
  '[Horizontal split]': '[水平拆分]',
  '[Vertical split]': '[垂直拆分]',
  '[Editor pane only]': '[仅保留编辑器面板]',
  '[Editor and preview swapped]': '[已对调编辑与预览位置]',
  '[Split preview toggled]': '[切换分栏预览]',
  '[No explorer available]': '[当前没有资源管理器]',
  '[Explorer expanded]': '[资源管理器已展开]',
  '[Explorer collapsed]': '[资源管理器已收起]',
  '[Message sent to tutor: {0}]': '[已向导师发送：{0}]',
  '[Cursor line centered]': '[光标行已居中]',
  '[No active editor]': '[当前没有活动编辑器]',
  '[No editor available]': '[没有可用的编辑器]',
  '[Focus returned to the editor]': '[焦点已回到编辑器]',
  '[Opening Vim command reference]': '[正在打开 Vim 命令参考]',
  '[Word wrap enabled]': '[已开启自动换行]',
  '[Word wrap disabled]': '[已关闭自动换行]',
  '[Word wrap setting is not supported in the current environment]': '[当前环境不支持自动换行设置]',
  '[Set option: {0}]': '[设置选项：{0}]',
  '[Opened web page: {0}]': '[已打开网页：{0}]',
  '[Browser tab opened]': '[已打开浏览器页签]',
  '[Opening a browser is not supported in the current environment]': '[当前环境不支持打开浏览器]',
  '[Marking is not supported in the current environment]': '[当前环境不支持划线]',
  '[Annotation is not supported in the current environment]': '[当前环境不支持注解]',
  '[Understanding is not supported in the current environment]': '[当前环境不支持了解]',
  '[Deep learning is not supported in the current environment]': '[当前环境不支持深度学习]',
  '[Asking is not supported in the current environment]': '[当前环境不支持提问]',
  '[Switching to edit is not supported in the current environment]': '[当前环境不支持切换到编辑模式]',
  '[Switching to view mode is not supported in the current environment]': '[当前环境不支持切换到浏览模式]',
  '[Code block folded]': '[代码块已折叠]',
  '[No foldable code block]': '[没有可折叠的代码块]',
  '[Code block unfolded]': '[代码块已展开]',
  '[No unfoldable code block]': '[没有可展开的代码块]',
  '[All code blocks folded]': '[所有代码块已折叠]',
  '[All code blocks unfolded]': '[所有代码块已展开]',
  '[No matching target: {0}]': '[未找到匹配的目标：{0}]',
  '[Opened: {0}]': '[已打开：{0}]',
  '[Please enter a target keyword to open]': '[请输入要打开的目标关键词]',
  'Unknown command: :{0}': '未知命令：:{0}',
  ':w Save | :q Close | :edit Edit | :browser Browser | :open Open target | :sp/:vs Split':
    ':w 保存 | :q 关闭 | :edit 编辑 | :browser 浏览器 | :open 打开目标 | :sp/:vs 拆分',
  ':w Save | :q Close (:q! force quit) | :preview Preview | :resources Explorer | :tabo Close others | :cheat Command reference | Ctrl-/= Fold/unfold':
    ':w 保存 | :q 关闭（:q! 强制退出）| :preview 预览 | :resources 资源管理器 | :tabo 关闭其他页签 | :cheat 命令参考 | Ctrl-/= 折叠/展开',

  // ---- Catalog / fence / style labels ----
  'Common': '常用',
  'Selection': '划词',
  'Indigo blue': '靛蓝',
  'Structured teaching layout component': '结构化教学布局组件',
  'Group {0}': '图组 {0}',
  'Image {0}': '图片 {0}',

  // ---- Close behavior ----
  'Closing quits the app.': '点关闭就退出程序。',
  'Close keeps the app running in the background: the window docks to the tray; click the tray icon to reopen.':
    '点关闭不退出：窗口收进托盘，程序留在后台继续运行，点托盘图标即可重新打开。',

  // ---- Migration scripts: m1 / m2 (outline → structure, retired placeholders) ----
  'Outline tree → structure graph': '大纲树 → 结构图',
  'Legacy migration (retired): structure view moved from a computed outline tree to a dragged node graph.':
    '历史迁移（已退役）：结构视图由计算得出的大纲树改为拖拽生成的节点图。',
  'Since v2, canvas coordinates are laid out by deriveCanvas; this retired migration no longer writes structure.json':
    '自 v2 起画布坐标由 deriveCanvas 自动铺排；本退役迁移不再写 structure.json',
  'Rebuild structure topology': '重建结构拓扑',
  'Legacy migration (retired): rebuilt persisted graphs using a document-then-outline topology.':
    '历史迁移（已退役）：按「文档优先、大纲次之」的拓扑重建持久化图。',
  'Since v2 all edges derive from the store (tree / ownership / goal binding); this retired migration no longer rebuilds':
    '自 v2 起所有边都由 store 派生（树 / 归属 / 目标绑定）；本退役迁移不再重建',
  'The canvas lays out automatically, no migration needed': '画布自动铺排，无需迁移',
  'Edges derive from the store, no rebuild needed': '连线由 store 派生，无需重建',

  // ---- Migration scripts: m3 (merge node files) ----
  'Merge node files (one file per node)': '合并节点文件（每节点单文件）',
  'In the old layout a node was spread across seven files: body .md, outline .outline.json, .meta.json, notes under notes/, super docs under superdocs/, exams under exams/ (exams and super docs were also duplicated in meta). This script folds them into one {node}.node.json and deletes the old files; adding a widget only needs a parts entry going forward.':
    '旧布局下一个节点分散在七个文件：正文 .md、大纲 .outline.json、.meta.json、notes/ 下的笔记、superdocs/ 下的超级文档、exams/ 下的试卷（试卷与超级文档还在 meta 里留了副本）。本脚本把它们合并进一个 {node}.node.json 并删除旧文件；此后添加部件只需在 parts 里加一条。',
  'Each node gains {node}.node.json holding body / outline / notes / exams / super docs':
    '每个节点得到 {node}.node.json，承载正文 / 大纲 / 笔记 / 试卷 / 超级文档',
  'Remove old .md / .meta.json / .outline.json / .notes/ / superdocs/ / exams/':
    '删除旧的 .md / .meta.json / .outline.json / .notes/ / superdocs/ / exams/',
  'Exams and super docs are no longer double-written (meta.json used to hold a full copy)':
    '试卷与超级文档不再双写（旧 meta.json 里留有完整副本）',
  'Note order now follows order inside the file, not a separate name list in meta':
    '笔记顺序现在按文件内顺序，不再依据 meta 里的独立名单',
  'Binaries (static / images / legacy file directories) stay in place, untouched by this channel':
    '二进制文件（static / images / 遗留文件目录）保持原位，不受本步影响',
  'Already-migrated goals are skipped (rerunnable)': '已迁移过的目标自动跳过（可重复执行）',
  'No nodes in the old layout (already migrated)': '没有旧布局下的节点（已迁移过）',
  'Migration self-check failed: the written files cannot be read back (do not touch the docs directory; back up first, then report)':
    '迁移自检失败：写出的文件无法读回（请勿改动 docs 目录；先备份，再反馈）',
  'Migration self-check failed: {0} nodes before migration, {1} read back afterward':
    '迁移自检失败：迁移前 {0} 个节点，读回后 {1} 个',
  'Merged files for {0} nodes (deleted {1} old files)': '已合并 {0} 个节点的文件（删除了 {1} 个旧文件）',

  // ---- Migration scripts: m4 (flatten goal nodes) ----
  'Flatten goal nodes to one level (decouple topology)': '将目标节点平铺到同一层级（解耦拓扑）',
  'Old storage nested child node directories under the parent directory (docs/{goal}/{parent}/{child}/...), tightly coupled to the ability to detach and reshape the topology graph. This script flattens every deep node to a first-level subdirectory under the goal (docs/{goal}/{node}/); topology changes no longer move files deeper on disk.':
    '旧存储把子节点目录嵌套在父目录之下（docs/{目标}/{父}/{子}/…），与脱离、重塑拓扑图的能力强耦合。本脚本把每个深层节点平铺到目标下的第一级子目录（docs/{目标}/{节点}/）；此后改动拓扑不再把文件在磁盘上下沉。',
  'All non-root node directories flatten directly under the goal (docs/{goal}/{node}/)':
    '所有非根节点目录直接平铺到目标下（docs/{目标}/{节点}/）',
  'Decouple physical paths from topology edges so relinking no longer changes disk layout':
    '物理路径与拓扑边解耦，重新挂接不再改变磁盘布局',
  "Safely migrate each node's legacy file directory and real working files (merged into the files area afterward)":
    '安全迁移每个节点的遗留文件目录与实际工作文件（随后并入文件区）',
  'No valid learning goal data': '没有有效的学习目标数据',
  'Migration self-check failed: the new flat structure cannot be read back': '迁移自检失败：新的平铺结构无法读回',
  'Migration self-check failed: node count mismatch (before {0}, after {1})':
    '迁移自检失败：节点数不一致（迁移前 {0}，迁移后 {1}）',
  'Successfully restructured and flattened {0} nodes to goal-level storage (cleaned {1} old level files)':
    '已完成重构并将 {0} 个节点平铺到目标层级存储（清理了 {1} 个旧层级文件）',

  // ---- Migration scripts: m5 (V4 flat graph) ----
  'V4 flat graph foundation': 'V4 扁平全图底座',
  'Move V3 heading-tree + per-ledger data to goals/{goalId}/{nodes}/*.json: unified nodes/edges, one UUID file, and UUID-keyed resources.':
    '把标题树 + 分账本的 V3 数据搬到 goals/{goalId}/{nodes}/*.json：统一 nodes/edges、UUID 单文件、按 UUID 归档资源。',
  'docs/{goal}/{node}/{node}.node.json → goals/{goalId}/nodes/{nodeId}.json':
    'docs/{目标}/{节点}/{节点}.node.json → goals/{goalId}/nodes/{nodeId}.json',
  'Nested notes[] / superdocs[] / outline / exam.nodeId → unified edges':
    '嵌套的 notes[] / superdocs[] / outline / exam.nodeId → 统一 edges',
  'o: prefixes become pure UUIDs (mapping recorded in manifest.legacyIdMap)':
    'o: 前缀换成纯 UUID（映射记入 manifest.legacyIdMap）',
  'Per-ledger edges merged into one edge table; coordinate keys mapped by id':
    '分账本边表合并为一张边表；坐标键按 id 映射',
  'static / images / files and legacy artifact files moved into UUID directories':
    'static / images / files 与遗留产物文件移入 UUID 目录',
  'V4 data already exists, skipped (idempotent)': '已是 V4 数据，跳过（幂等）',
  'No V3 goals, no files written': '没有 V3 目标，未写任何文件',
  '{0} files failed to write (disk read-only or occupied?)': '{0} 个文件写入失败（磁盘只读或被占用？）',
  'Incomplete migration: {0}': '迁移不完整：{0}',
  '{0} goals / {1} nodes / {2} edges; moved {3} resource dirs, skipped {4}; {5} sidecar files; old docs/ kept as-is':
    '{0} 个目标 / {1} 个节点 / {2} 条边；移动 {3} 个资源目录，跳过 {4} 个；{5} 个附属文件；旧 docs/ 保持原样',

  // ---- Migration scripts: m6 (flatten outline layer) ----
  'Flatten outline nodes': '抹平大纲节点',
  'Attach outline children directly to the outline parent, removing the outline layer and collapsing to a single upstream.':
    '把大纲节点的子节点直接挂到它的父节点下，去掉大纲这一层，并收敛为单上游。',
  'Parent → outline → chapter becomes parent → chapter': '父文档 → 大纲 → 章节 变为 父文档 → 章节',
  'Nested outlines float up recursively; child order is replayed from outline targets':
    '嵌套大纲递归上浮；子节点顺序按大纲目标项重放',
  'Outline node files removed; originals backed up to goals/{goalId}/legacy-outlines.json':
    '大纲节点文件删除；原文备份到 goals/{goalId}/legacy-outlines.json',
  'Legacy multi-upstream nodes collapse to one upstream edge': '历史多上游节点收敛为一条上游边',
  'Slot fields on edges cleared': '清除边上的 slot 字段',
  'No outline nodes, skipped (idempotent)': '没有大纲节点，跳过（幂等）',
  'Failed to back up outline originals: {0}': '备份大纲原文失败：{0}',
  'Removed {0} outline nodes; attached {1} children; {2} orphaned; tightened {3} multi-upstream edges':
    '已删除大纲 {0} 个；挂回子节点 {1} 个；游离 {2} 个；收敛多上游 {3} 条',

  // ---- Migration scripts: m7 (notes to files, projects to directories) ----
  'Notes to files, projects to directories': '笔记转文件、项目改名目录',
  'Write note bodies to files/notes and turn note nodes into file nodes in place; rename project nodes to directory nodes.':
    '把笔记正文写入 files/notes，并把笔记节点原地改成文件节点；项目节点更名为目录节点。',
  'Note node kind=note → file, body written to goals/{goalId}/files/notes/':
    '笔记节点 kind=note → file，正文写到 goals/{goalId}/files/notes/',
  'Node ids, edges, canvas positions, and group references stay unchanged': '节点 id / 边 / 画布位置 / 归纳引用保持不变',
  'Project node kind=project → directory (display name: Directory)': '项目节点 kind=project → directory（显示名：目录）',
  'No note / project nodes, skipped (idempotent)': '没有笔记 / 项目节点，跳过（幂等）',
  'Failed to write note file: {0}': '写入笔记文件失败：{0}',
  'Converted {0} notes to files; renamed {1} projects to directories': '笔记转文件 {0} 个；项目改目录 {1} 个',

  // ---- Migration scripts: m8 (superdocs / classrooms to files) ----
  'Superdocs / classrooms to files': '超级文档 / 课堂转文件',
  'Write superdoc HTML and classroom lesson XML to goals/{goalId}/files, and turn the original nodes in place into file nodes with a viewer; ids / edges / canvas positions stay unchanged.':
    '把超级文档 HTML 与课堂课件 XML 写入 goals/{goalId}/files，并把原节点原地改成带 viewer 的文件节点；id / 边 / 画布坐标保持不变。',
  'superdoc node kind=superdoc → file, content to files/superdocs/*.html (with unyra-viewer meta)':
    'superdoc 节点 kind=superdoc → file，内容写到 files/superdocs/*.html（带 unyra-viewer meta）',
  'classroom node kind=classroom → file, content to files/classrooms/*.lesson.xml':
    'classroom 节点 kind=classroom → file，内容写到 files/classrooms/*.lesson.xml',
  'Old tabs still open by original node id; file.viewer routes to the superdoc / classroom viewer':
    '旧页签仍按原节点 id 打开，由 file.viewer 路由到超级文档 / 课堂查看器',
  'No superdoc / classroom nodes, skipped (idempotent)': '没有超级文档 / 课堂节点，跳过（幂等）',
  'Converted {0} superdocs to files; {1} classrooms to files': '超级文档转文件 {0} 个；课堂转文件 {1} 个',

  // ---- Migration scripts: m9 (exams to files) ----
  'Exams to XML files': '试卷转 XML 文件',
  'Write exam papers to goals/{goalId}/files/*.exam.xml, turning original exam nodes in place into file + viewer exam; ids / edges / positions / answer records stay unchanged.':
    '把试卷卷面写入 goals/{goalId}/files/*.exam.xml，原 exam 节点原地改成 file + viewer exam；id / 边 / 坐标 / 作答记录保持不变。',
  'exam node kind=exam → file, data.viewer=exam': 'exam 节点 kind=exam → file，data.viewer=exam',
  'Paper written to files/*.exam.xml (dedicated XML syntax; attempts stay in node cache)':
    '卷面写入 files/*.exam.xml（专属 XML 语法；attempts 仍留在节点缓存）',
  'Old exam tabs, answer records, and agents keep working by original node id': '旧 exam 页签、作答记录和 agent 仍按原节点 id 工作',
  'No exam nodes, skipped (idempotent)': '没有试卷节点，跳过（幂等）',
  'Converted {0} exams to files': '试卷转文件 {0} 个',

  // ---- Migration shared body strings ----
  'No data to migrate': '没有可迁移的数据',
  'All nodes are already stored at one level (already migrated)': '所有节点已在同一级存储（已迁移过）',
  'Failed to write {0}': '写入 {0} 失败',
  'Failed to update {0}': '更新 {0} 失败',
  'Failed to delete {0}': '删除 {0} 失败',
  'Failed to write file: {0}': '写入文件失败：{0}',

  // ---- LaTeX render labels (blocks.ts; env names are parse keys, labels are pure render) ----
  'Theorem': '定理',
  'Lemma': '引理',
  'Proposition': '命题',
  'Corollary': '推论',
  'Definition': '定义',
  'Example (theorem)': '例',
  'Exercise': '习题',
  'Problem': '问题',
  'Solution': '解答',
  'Remark': '注',
  'Note (remark)': '说明',
  'Claim': '断言',
  'Assumption': '假设',
  'Conclusion': '结论',
  'Conjecture': '猜想',
  'Axiom': '公理',
  'Abstract': '摘要',
  'Proof': '证明',
  'Figure': '图',
  'Table': '表',
  'References': '参考文献',
  'Chapter {0}': '第 {0} 章',
  '(Referenced in {0}; the built-in reader does not expand subfiles)': '（此处引用 {0}，内置阅读不展开子文件）',
  '(TikZ drawing is not rendered)': '（TikZ 绘图未渲染）',
}

export default dict
