/**
 * 英文字典：插件系统（顶栏入口、配置页宿主、设置里的插件列表、管理器报错）。
 *
 * 键 = 界面里的中文原文，逐字节一致（含全角标点）；插值用 {0} {1}。
 */
const dict: Record<string, string> = {
  '插件': 'Plugins',
  '插件配置': 'Plugin settings',
  '已启用的插件': 'Enabled plugins',
  '还没有启用的插件。到「设置 → 插件」打开插件目录，放入 uuid 目录后启用。':
    'No plugins are enabled yet. Open the plugin folder in Settings → Plugins, add a uuid folder, then enable it.',
  '插件配置页渲染失败': 'This plugin page failed to render',
  '插件不存在或已删除': 'This plugin no longer exists',
  '插件没有装载成功，先到「设置 → 插件」里修正入口或重新启用。':
    'The plugin did not load. Fix its entry in Settings → Plugins, or enable it again.',
  '这个插件没有注册配置页。': 'This plugin did not register a settings page.',
  '插件与扩展': 'Plugins & extensions',
  '管理以 uuid 目录安装的本地插件。': 'Manage local plugins installed as uuid folders.',
  '打开插件目录': 'Open plugin folder',
  '刷新': 'Refresh',
  '已刷新，共 {0} 个插件': 'Refreshed — {0} plugins',
  '已启用并生效': 'Enabled and active',
  '已停用并卸载': 'Disabled and unloaded',
  '已重新加载': 'Reloaded',
  '重新加载（改动立即生效）': 'Reload (changes take effect immediately)',
  '[实验性特性 · Beta]': '[Experimental · Beta]',
  '插件目录名必须是 uuid，入口为 main.js / jsx / ts / tsx；可在 src/ 等子目录拆多个模块。插件可注册配置页与音视频来源。本地插件与应用同权，请只安装来源可靠的插件。':
    'Plugin folder names must be uuids, with a main.js / jsx / ts / tsx entry. Modules can be split across src/ and other subfolders. Plugins can register a settings page and a media source. Local plugins run with the same privileges as the app — only install plugins from sources you trust.',
  '插件目录里还没有 uuid 子目录。放入一个插件目录后点「刷新」。':
    'The plugin folder has no uuid subfolder yet. Add one, then click Refresh.',
  '插件目录结构：manifest.json、main.js / jsx / ts / tsx、src/ 等模块、unyra.d.ts、cover.*、assets/、data.jsonl。目录：':
    'Plugin folder layout: manifest.json, main.js / jsx / ts / tsx, modules such as src/, unyra.d.ts, cover.*, assets/, data.jsonl. Folder: ',
  '创建插件': 'Create plugin',
  '已创建插件模板（默认未启用），可在插件目录里继续编辑':
    'Plugin template created (disabled by default). Keep editing it in the plugin folder.',
  '写入 unyra.d.ts（升级类型提示）': 'Write unyra.d.ts (refresh type hints)',
  '已写入 unyra.d.ts': 'unyra.d.ts written',
  '插件模块路径不合法：{0}': 'Invalid plugin module path: {0}',
  '插件模块路径重复：{0}': 'Duplicate plugin module path: {0}',
  '插件入口不在源码里：{0}': 'Plugin entry is missing from its sources: {0}',
  '插件模块不能离开插件目录：{0}': 'Plugin modules cannot leave the plugin folder: {0}',
  '插件模块找不到「{0}」（从 {1} 引入）': 'Plugin module "{0}" not found (imported from {1})',
  '插件模块不在源码里：{0}': 'Plugin module is missing from its sources: {0}',
  '插件 JSON 模块「{0}」解析失败：{1}': 'Could not parse plugin JSON module "{0}": {1}',
  '插件模块「{0}」编译失败：{1}': 'Could not compile plugin module "{0}": {1}',
  '插件模块「{0}」引入「{1}」失败：{2}': 'Plugin module "{0}" could not import "{1}": {2}',
  '插件模块「{0}」执行失败：{1}': 'Plugin module "{0}" failed to run: {1}',
  '插件源码文件太多（上限 {0} 个）': 'Too many plugin source files (limit {0})',
  '插件模块「{0}」太大了（上限 {1} KB）': 'Plugin module "{0}" is too large (limit {1} KB)',
  '插件源码总量太大了（上限 {0} MB）': 'Plugin sources are too large in total (limit {0} MB)',
  '插件模板创建失败：{0}': 'Could not create the plugin template: {0}',
  '插件类型声明写入失败：{0}': 'Could not write the plugin type declarations: {0}',
  '插件运行安全机制': 'Plugin execution safety',
  '插件代码在应用内执行，可读取当前用户的数据与访问本地磁盘。请仅安装来源可靠、内容清晰的插件。':
    'Plugin code runs inside the app and can read the current user data and access the local disk. Only install plugins from trusted sources with clear code.',
  '已就绪': 'Ready',
  '装载失败': 'Failed to load',
  '已装载': 'Loaded',
  '未启用': 'Not enabled',
  '已停用，热卸载中': 'Disabled, unloading',
  '配置页：{0}': 'Settings page: {0}',
  '音频来源': 'Audio source',
  '视频来源': 'Video source',
  '播放流': 'stream',
  '字幕直取': 'transcript',
  '一个插件只能注册一个配置页': 'A plugin can register only one settings page',
  '一个插件只能注册一个音视频来源': 'A plugin can register only one media source',
  'registerSettingsPage 只能在插件入口装载期调用':
    'registerSettingsPage can only be called while the plugin entry is loading',
  'registerMediaSource 只能在插件入口装载期调用':
    'registerMediaSource can only be called while the plugin entry is loading',
  '插件「{0}」没有装载上下文（检查插件是否启用）':
    'Plugin "{0}" has no loaded context (check whether it is enabled)',
  '插件不支持依赖「{0}」（只允许 unyra / react / react/jsx-runtime）':
    'Plugin dependency "{0}" is not allowed (only unyra / react / react/jsx-runtime)',
  '插件编译失败：{0}': 'Plugin compile failed: {0}',
  '插件数据写不进去': 'Could not write plugin data',
  '插件不在了': 'The plugin is gone',
  '打不开插件目录': 'Could not open the plugin folder',
  '没能保存': 'Could not save',
  '应用没有跑在 Electron 里': 'The app is not running in Electron',
  '插件没有启用': 'The plugin is not enabled',
}

export default dict
