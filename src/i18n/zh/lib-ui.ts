/**
 * 中文词典分片（lib-ui.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
﻿/**
 * English dictionary: user-visible copy for the lib layer (menus, overlays, export, voice,
 * etc.).
 *
 * Keys are the Chinese source strings byte-exact (including full-width punctuation);
 * interpolation uses {0} {1}. This file is maintained only by the 'lib layer' slice integrator.
 * Keys already registered in another slice are not repeated here (e.g. shortcut static key
 * names, update static copy, 'copy / delete / collapse / save failed / download failed /
 * untitled document / '{0} 月 {1} 日'').
 */
const dict: Record<string, string> = {
  /* ---------- lib/time.ts: relative time (shown in the recent list) ---------- */
  '{0} min ago': '{0} 分钟前',
  '{0} h ago': '{0} 小时前',

  /* ---------- lib/shortcuts.ts: rebinding errors (occupancy reason and conflict-name keys live in the shell slice) ---------- */
  '{0} is reserved for "{1}"; pick another': '{0} 是「{1}」用的，换一个',
  'Clashes with "{0}"; pick another': '和「{0}」撞了，换一个',
  'Paste': '粘贴',
  'Cut': '剪切',
  'Select all': '全选',
  'Undo': '撤销',
  'Redo': '重做',
  'Find': '查找',
  'Print': '打印',
  'Reload the window': '重新加载窗口',
  'Close the current dialog': '关闭当前弹窗',

  /* ---------- lib/update.ts: http failure branch and default branch ---------- */
  'The download server returned an error: {0}. It will retry on next launch.': '下载服务器返回了错误：{0}。下次启动会自动再试。',
  'The download server returned an error. It will retry on next launch.': '下载服务器返回了错误。下次启动会自动再试。',
  // 'Checking for updates failed this time.…' is already registered in the shell slice; not repeated here

  /* ---------- lib/outline.ts ---------- */
  'Untitled heading': '未命名标题',

  /* ---------- lib/modalConfirm.tsx ---------- */
  'OK': '确定',

  /* ---------- lib/native.ts ---------- */
  'Electron runtime not detected: start the desktop app with npm run electron:dev instead of opening it directly in a browser.': '未检测到 Electron 运行环境：请用 npm run electron:dev 启动桌面应用，而不是直接在浏览器里打开。',

  /* ---------- lib/localFiles.ts ---------- */
  'Cannot read this file: the app is not running inside Electron': '读不到这个文件：应用没有跑在 Electron 里',
  'Save failed: the app is not running inside Electron': '保存失败：应用没有跑在 Electron 里',

  /* ---------- lib/plugins.ts: errors shown on the settings page when loading or toggling plugins ---------- */
  'Unknown plugin category: {0}': '未知的插件类别：{0}',
  'Video / audio sources': '视频 / 音频来源',
  'Provides streams and transcripts for the Video study tab, or hands audio to speech recognition.': '给「视频学习」页签提供流与字幕，或把音频交给语音识别。',
  'Video source': '视频来源',
  'Audio source': '音频来源',
  'playable stream': '播放流',
  'subtitles': '字幕直取',
  'The plugin\'s {0} must be an array': '插件的 {0} 必须是数组',
  'The plugin\'s settings must be an array': '插件的 settings 必须是数组',
  'Every settings entry must be an object': 'settings 里的每一项都必须是对象',
  'A settings field is missing its key': 'settings 字段缺少 key',
  'Duplicate settings key: {0}': 'settings 字段 key 重复：{0}',
  'Unknown settings type for field “{0}”': 'settings 字段「{0}」的 type 不认识',
  'Settings field “{0}” is missing a label': 'settings 字段「{0}」缺少 label',
  'Settings field “{0}” is a select and needs options': 'settings 字段「{0}」是 select，必须给 options',
  'The plugin needs apiVersion: 1 (host contract v1; the plugin declares {0})': '插件需要 apiVersion: 1（当前宿主契约 v1，插件里写的是 {0}）',
  'The plugin\'s kinds must include video or audio': '插件的 kinds 必须是 video / audio 之一',
  'The plugin\'s provides must include stream or transcript': '插件的 provides 必须是 stream / transcript 之一',
  'The plugin is missing match(input)': '插件缺少 match(input) 函数',
  'The plugin is missing resolve(host, matched)': '插件缺少 resolve(host, matched) 函数',
  'Plugin “{0}” has no host context (restart the app and retry)': '插件「{0}」没有装载上下文（重启应用后重试）',
  'No plugin handles this input: {0}. Install and configure video source plugins under Settings → Plugins → Video / audio sources.': '没有插件支持这个输入：{0}。视频来源插件在「设置 → 插件 → 视频 / 音频来源」里安装与配置。',
  'The plugin did not hand over an object': '插件没有交出对象',
  'The plugin is missing an id': '插件缺少 id',
  'No plugin category is available': '没有可用的插件类别',
  'Plugin id "{0}" is already taken by "{1}"': '插件 id「{0}」已被「{1}」占用',
  'Cannot list the plugin folder: the app is not running inside Electron': '列不出插件目录：应用没有跑在 Electron 里',
  'The plugin did not hand over an object (call register({…}))': '插件没有交出对象（需要调用 register({…})）',
  // 'Cannot read plugin file:…', 'Could not save', 'Cannot open plugin directory' are already registered in the shell slice; not repeated here
  'The app is not running inside Electron': '应用没有跑在 Electron 里',

  /* ---------- Document fences (lib/documentFences.ts): shape validation was removed with the plugin system ---------- */

  /* ---------- lib/staticView.ts: resource placeholders and missing state ---------- */
  'Reading...': '正在读取…',
  'Image failed to load': '图片读取失败',
  'File missing': '文件缺失',
  'The file is not in the resource folder': '文件不在资源目录里',
  'Resource not found · {0}': '资源不存在 · {0}',
  'Resource not found': '资源不存在',
  'Resource not found: {0} (the manifest has no such reference)': '资源不存在：{0}（清单里没有这条引用）',
  'Resource not found (the manifest has no such reference)': '资源不存在（清单里没有这条引用）',

  /* ---------- lib/exportDoc.ts: exported files and suggested file names ---------- */
  'Document-{0}': '文档-{0}',
  'Unyra · Study document': '归一 UNYRA · 学习文档',
  'Exported by Unyra': '由 归一 Unyra 导出',
  '[Image {0} not embedded]': '［图片 {0} 未内嵌］',
  '[Image missing: {0}]': '［图片不在：{0}］',
  '[Image missing]': '［图片不在］',

  /* ---------- lib/plot.ts: error placeholder for function plots ---------- */
  'The plot library has an unexpected export shape': '函数图像组件的导出形态异常',
  'The plot is malformed (a JSON object with data is required)': '函数图像格式不正确（需要一段含 data 的 JSON）',
  'Failed to load the plot library: {0}': '函数图像组件加载失败：{0}',
  'Failed to load the plot library': '函数图像组件加载失败',
  'Plotting failed: {0}': '函数图像绘制失败：{0}',
  /* ---------- 'Ask the tutor to fix it' on the plot error card ---------- */
  'Ask the tutor to fix it': '让导师修复',
  'Sent to the tutor': '已把报错发给导师',
  'Sent to the tutor — see the chat panel': '已把报错发给导师，请看对话栏',
  'This page has no matching tutor conversation, so it cannot be sent automatically': '这一页没有对应的导师会话，无法自动发送',
  'The plot drew no visible curve: the expression has no value over the plotted range (outside its domain, division by zero, or the variable is not x). Check the expression and the xAxis / yAxis range': '函数图像没有画出可见曲线：表达式在绘图区间内没有取值（定义域外、分母为零，或变量名不是 x）。请检查表达式与 xAxis / yAxis 的区间',

  /* ---------- lib/plot.ts and document fences: plot placeholders and fallback ---------- */
  'The plot is empty': '函数图像内容为空',
  'The plot expression contains disallowed content': '函数图像表达式含有不被允许的内容',
  'Drawing the plot...': '正在绘制函数图像…',

  /* ---------- lib/mermaid.ts: collapsing overly tall charts ---------- */
  'Expand chart': '展开图表',
  'Collapse chart': '收起图表',

  /* ---------- lib/annotation/popup.ts: 'edit / delete' on the overlay ---------- */
  'Edit this note': '修改这条笔记',

  /* ---------- lib/voice/session.ts: prompts and errors for one recording session ---------- */
  'Recognition failed': '识别失败',
  'Nothing was recognised in those {0} seconds — try again': '这一段没有听清（{0} 秒），再说一次试试',
  /* ---------- lib/voice/mic.ts: microphone errors and device descriptions ---------- */
  'No audio track': '没有音轨',
  'Unknown device': '未知设备',
  '{0} channels': '{0} 声道',
  'Microphone access was denied: allow this app to use the microphone in the system settings (Windows: Settings → Privacy & security → Microphone)': '麦克风权限被拒绝了：请在系统设置里允许本应用使用麦克风（Windows：设置 → 隐私和安全性 → 麦克风）',
  'No usable microphone device was found': '没有找到可用的麦克风设备',
  'Could not open the microphone: {0}': '打不开麦克风：{0}',
  'The microphone is unavailable in this environment (navigator.mediaDevices is missing)': '这个运行环境拿不到麦克风（navigator.mediaDevices 不可用）',
  'The audio subsystem did not start (AudioContext is {0}); try another input device or restart the app': '音频子系统没有启动（AudioContext 处于 {0}）：换个输入设备或重启应用再试',

  /* ---------- lib/audio/loopback.ts: system audio loopback and top-bar waveform ---------- */
  'Audio is unavailable in this environment (navigator.mediaDevices is missing)': '这个运行环境拿不到音频（navigator.mediaDevices 不可用）',
  'System audio is inactive or device has no sound output': '系统音频未激活或设备无声音输出',
  'The audio subsystem did not start (AudioContext is {0})': '音频子系统没有启动（AudioContext 处于 {0}）',
  'Listening to system audio': '正在监听系统音频',
  'Output device changed, reconnecting to system audio': '输出设备变了，重新接系统音频',
  'System audio is unavailable: {0}': '系统音频拿不到：{0}',

  /* ---------- lib/voice/plugin.ts and guards for functional plugins ---------- */
  'Voice input': '语音输入',
  'Cannot tell right now whether this can be enabled (is the app running outside Electron?)': '暂时判断不了能不能启用（应用没跑在 Electron 里？）',
  'Functional plugins': '功能性插件',
  'configurable': '可配置',
  'works out of the box': '开箱即用',
  'Configure': '配置',
  /* ---------- Voice input settings page (settings/PluginVoicePage) ---------- */
  'Recognition': '识别',
  'Auto': '自动',
  'Chinese': '中文',
  'on': '开',
  'off': '关',
  /* ---------- Capability integration (Settings → Model → Capabilities, see settings/CapabilitiesPage) ---------- */
'No DeepSeek provider is configured yet. Capabilities set to "DeepSeek official" reuse its API key — create one under Providers & Models first.': '尚未配置 DeepSeek 提供商。选择「DeepSeek 官方」接入的能力会复用它的 API Key——请先到「提供商与模型」创建。',
'Capabilities set to "DeepSeek official" reuse the API key of provider {0} — the same key as web search; no need to fill it again.': '「DeepSeek 官方」接入自动复用提供商（{0}）的 API Key，与网络搜索同源，无需重复填写。',
'Text to speech (TTS)': '文字转语音 (TTS)',
'Reads AI messages aloud; results are cached locally, so replaying never bills twice': '朗读 AI 消息；结果本地缓存，重听不再计费',
'Browser Web Speech — free and offline': '浏览器 Web Speech，免费离线',
'Requires a configured DeepSeek provider first': '需要先配置 DeepSeek 提供商',
'Reuses the provider API key (pay per use)': '复用提供商 API Key（按量计费）',
'Local adapter': '本地适配器',
'Your own OpenAI-compatible /audio/speech service': '自架 OpenAI 兼容 /audio/speech',
'Your own OpenAI-compatible /audio/transcriptions service': '自架 OpenAI 兼容 /audio/transcriptions',
'Your own OpenAI-compatible vision model': '自架 OpenAI 兼容视觉模型',
'Off': '关闭',
'Hides the read-aloud button': '隐藏朗读按钮',
'Voice': '音色',
'Stella (female)': 'Stella（女声）',
'Tide (male)': 'Tide（男声）',
'Service URL (ending with /v1)': '服务地址（以 /v1 结尾）',
'API key (optional)': 'API Key（选填）',
'Speech to text (STT)': '语音转文字 (STT)',
'The microphone button in the mentor input; recordings stay in memory only': '导师输入框的麦克风按钮；录音只存在内存里',
'Recording noise gate ({0})': '录音降噪（{0}）',
'Higher is sturdier against noise, but may drop soft speech': '越高越不怕环境噪声，也越容易漏掉轻声',
'Text recognition (OCR)': '文字识别 (OCR)',
'Text layer for scanned PDF pages; every page result is cached on disk': 'PDF 扫描件的文字层；每页结果落盘缓存',
'Recognition mode': '识别档位',
'Cloud files (Files API)': '云端文件 (Files API)',
'Optional capability': '可选能力',
'The current provider has Files API disabled — enable it in the advanced settings of that provider.': '当前提供商未启用 Files API——可在提供商高级配置里打开。',
'Once a DeepSeek provider is configured with Files API enabled, you can manage cloud files here (upload / list / delete).': '配置 DeepSeek 提供商并启用 Files API 后，可以在这里管理云端文件（上传 / 列出 / 删除）。',
'Files uploaded to DeepSeek cloud (user_data)': '上传到 DeepSeek 云端的文件（user_data）',
'Refresh': '刷新',
'Uploaded: {0}': '已上传：{0}',
'Deleted: {0}': '已删除：{0}',
'Delete cloud file': '删除云端文件',
'Click Refresh to fetch the cloud file list.': '点「刷新」拉取云端文件列表。',
'No files in the cloud yet.': '云端还没有文件。',
'Upload failed': '上传失败',
'about ¥1.5 per 1,000 pages': '约 1.5 元/千页',
'Server-side tools': '服务端工具',
'Web capabilities executed on the DeepSeek servers: search and fetch are billed per call, answers cite sources. Supported by the deepseek-flash model only.': '由 DeepSeek 服务端执行的联网能力：搜索与抓取按次另计费，结果自动附带引用。仅 deepseek-flash 模型支持。',
'The model searches when it needs fresh info; mutually exclusive with the mentor tool loop (skipped on tool turns) - plain chat only': '模型需要最新信息时自动搜索；与智能导师的工具循环互斥（工具轮不注入），纯聊天可用',
'Read links': '阅读链接',
'URLs in the message are fetched by the server before answering (deepseek_read_url)': '消息里的 URL 由服务端抓取正文后再作答（deepseek_read_url）',
'Files API (cloud files)': 'Files API（云端文件）',
'Not every provider offers cloud files. When enabled, cloud files are managed under Settings → Model → Capabilities; keep it off otherwise.': '并非所有提供商都提供云端文件能力。开启后可在「设置 → 模型 → 能力接入」里管理云端文件；不需要时保持关闭。',
'Enable Files API': '启用 Files API',
'Upload / list / delete files on the provider side (DeepSeek /files endpoint; works out of the box)': '上传 / 列出 / 删除提供商侧的文件（DeepSeek：/files 端点，默认开箱即用）',
'Speech recognition is not set up: enable it under Settings → Model → Capabilities': '语音识别未接入：到「设置 → 模型 → 能力接入」里启用',
'Speech recognition is not set up: enable it under Settings → Model → Capabilities (DeepSeek or a local service)': '语音识别未接入：到「设置 → 模型 → 能力接入」里启用（DeepSeek 或本地服务）',
'OCR is not set up, so text on scanned pages cannot be selected or copied yet. Enable it under Settings → Model → Capabilities (DeepSeek or a local service).': '当前未接入 OCR 文字识别，扫描件页面文字暂无法直接框选与复制。可在「设置 → 模型 → 能力接入」中启用（DeepSeek 或本地服务）。',
'Model capabilities (DeepSeek / local service)': '模型能力 (DeepSeek / 本地服务)',
'Decided by Settings → Model → Capabilities: official DeepSeek voices or a local OpenAI-compatible service; results are cached locally.': '由「设置 → 模型 → 能力接入」决定：DeepSeek 官方音色或本地 OpenAI 兼容服务，结果本地缓存。',
'TTS is not set up: pick DeepSeek or a local service under Settings → Model → Capabilities': 'TTS 尚未接入：到「设置 → 模型 → 能力接入」选择 DeepSeek 或本地服务',
'Local voice {0}': '本地音色 {0}',
'Local adapter default voice': '本地适配器默认音色',
'Manage Markdown syntax extensions and video-source plugins.': '管理 Markdown 语法增强与视频来源插件。',
'Local plugins placed in the data folder run with the same rights as the app (they can read your notes and reach the disk). Only install scripts you can read and trust. (Speech and recognition capabilities have moved to Settings → Model → Capabilities and are no longer plugins.)': '用户放置在数据目录下的本地插件具备与应用同等的运行权限（可读取笔记内容与访问本地磁盘）。请仅安装来源可靠、内容清晰的脚本插件。（语音与识别类能力已迁至「设置 → 模型 → 能力接入」，不再作为插件提供。）',

/* ---------- PDF viewer context menu (learn/pdf/PdfContextMenu) ---------- */
'Clear the OCR cache of this document': '清除本文档 OCR 缓存',
'Inspect OCR result of this page': '查看本页 OCR 识别详情',
'OCR details - page {0}': 'OCR 识别详情 · 第 {0} 页',
'Reading... (if this page is not cached it will be recognized now)': '读取中…（缓存没有这一页时会当场识别一次）',
'OCR (cache hit)': 'OCR（缓存命中）',
'OCR (recognized just now)': 'OCR（本次现识）',
'PDF vector text (no OCR involved)': 'PDF 矢量文本（不经 OCR）',
'No text layer on this page (fast mode has no coordinates, so nothing is attached)': '本页没有任何文字层（快速识别档无坐标时不挂贴）',
'Mode': '档位',
'not set up': '未接入',
'{0} lines': '{0} 行',
'Parsed lines (exactly what the overlay uses)': '解析结果（挂贴用的就是这些行与坐标）',
'Text': '文字',
'W': '宽',
'H': '高',
'No lines were parsed': '没有解析出任何行',
'Raw OCR response (markers as-is)': '识别服务原始返回（含标记原样）',
'Copy raw response': '复制原始返回',
'(none - vector path skips OCR, or this page has no OCR result)': '（无——矢量路径不经 OCR，或这一页没有识别结果）',
'Set up OCR': '接入 OCR',
'Fast (plain text, no selection layer)': '快速识别（纯文字抽取，不可选区）',
'Layout-aware (positioned text, selectable & copyable)': '版面识别（带定位坐标，可选区复制）',
'Windows built-in OCR - fully offline, free, word-level positioning': 'Windows 内置 OCR，完全离线免费，词级定位',

/* ---------- Mic button on the composer (agent/panel/MicButton) ---------- */
  'Voice input: click to start — words land in the box as you speak': '语音输入：点一下开始，边说边写进输入框',
  'Done (Space / Enter)': '完成（空格 / 回车）',
  'Recording ({0}) — press Space/Enter or click again to finish; Esc discards the rest': '正在录音（{0}）——按空格/回车或再点一下完成，Esc 丢弃剩余录音',
  'Space to stop': '空格结束',
  'Space': '空格',

  /* ---------- lib/notice.ts: wording when the remote announcement cannot be fetched (shown in the announcement dialog) ---------- */
  'Announcements are only available in the desktop app.': '公告功能需要在桌面应用里使用。',
  'No announcement URL is configured yet (see src/lib/noticeConfig.ts).': '还没有配置公告地址（见 src/lib/noticeConfig.ts）。',
  'Timed out fetching the announcement. Nothing else is affected; it will retry on the next launch.': '获取公告超时了。不影响使用，下次启动会自动再试。',
  'Could not fetch the announcement: {0}': '没能获取公告：{0}',
  'Could not fetch the announcement (network or URL problem).': '没能获取公告（网络或地址有问题）。',
  'The announcement is not valid JSON and was ignored.': '公告不是合法的 JSON，已忽略。',
  'The announcement is missing required fields or has the wrong types and was ignored.': '公告缺少必需字段或字段类型不对，已忽略。',

}

export default dict
