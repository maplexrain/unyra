/**
 * 中文词典分片（setting-center.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
export default {
  'Setting center': '设置中心',
  'Every registered setting module is listed here: each has a stable id, a callable interface signature for agents, and one shared settings form. Agents find modules with api.setting.list / search and change them with api.setting.set — a setting bubble with the form pops up in the current chat, where you can also adjust it directly.': '这里是所有已注册的设置模块：每个模块都有稳定的 id、可被智能体调用的接口签名，以及同一套设置表单。智能体通过 api.setting.list / search 找到模块，再用 api.setting.set 修改时，会在当前聊天里弹出带表单的设置气泡，你也可以直接在气泡里调节。',
  'No setting modules are registered yet.': '还没有注册任何设置模块。',
  'Callable interface': '调用接口',
  'Adjusted setting: {0}': '已调整设置：{0}',
  'Applying…': '正在应用…',
  'Failed to apply': '应用失败',
  '{0} changed setting: {1}': '{0} 调整了设置：{1}',
  '[Settings]': '［设置］',

  // appearance.theme
  'App theme colors: follow the system light/dark mode, or pin a paper-ink, elegant, or dark theme.': '应用界面的主题配色，可跟随系统浅色/深色，或固定一套纸墨、雅致、暗色主题。',
  'Theme': '主题',
  'UI color theme': '界面主题配色',
  'UI color theme; custom means a user-created theme': '界面主题配色；custom 表示用户创建的主题',
  'Custom theme ID': '自定义主题 ID',
  'Required when theme is custom; find it under My themes in Appearance.': 'theme 为 custom 时必填，可从设置页「我的主题」查看',
  'theme must be a built-in theme or custom': 'theme 必须是内置主题或 custom',
  'A custom theme needs a valid customThemeId': 'custom 主题需要有效的 customThemeId',

  // appearance.cards
  'Stack depth': '牌堆纵深',
  '3D depth, flip trajectory, and bounce feel when consecutive messages stack into physical cards.': '连续消息叠成实体牌堆时的 3D 纵深、翻牌轨迹与弹性手感。',
  'Depth strength of the message stack (multiplier)': '连续消息叠放的纵深强度（倍率）',
  'Exit trajectory of the old card during a flip': '翻牌时旧卡的抽离轨迹',
  'Speed and bounce feel of the landing animation': '落位动画的速度与回弹手感',
  'cardStackMotion must be arc, peel, or fan': 'cardStackMotion 必须是 arc / peel / fan 之一',
  'cardStackFeel must be soft, crisp, or bouncy': 'cardStackFeel 必须是 soft / crisp / bouncy 之一',

  // appearance.typography
  'Global font': '全局字体',
  'Custom font': '自定义字体',
  'Global font, UI font scale, and text stroke toggle, color, and width.': '应用的全局字体、UI 字号系数，以及文字描边的开关、颜色与厚度。',
  'Global UI font scale (1 is default)': '全局 UI 字体大小系数（1 为默认）',
  'Whether UI text is outlined': '是否给界面文字加描边',
  'Outline color (any CSS color)': '描边颜色（任意 CSS 颜色）',
  'Outline width (em)': '描边厚度（em）',
  'Text outline': '文字描边',
  'Outline color': '描边颜色',
  'Outline width': '描边厚度',
  'Global font & typography': '全局字体与排版',

  // appearance.background
  'Sequential': '顺序播放',
  'Random': '随机播放',
  'Enable global image background': '启用全局图片背景',
  'Global image background': '全局图片背景',
  'Single image': '单张图片',
  'Image group slideshow': '图片组轮播',
  'Fill mode': '填充方式',
  'UI opacity': '界面透明度',
  'Background blur': '背景模糊',
  'Slideshow interval': '轮播间隔',
  'Slideshow order': '轮播顺序',
  'Whether the global image background is shown': '是否显示全局图片背景',
  'Single image or image group slideshow': '单张图片或图片组轮播',
  'Fill strategy for the background image': '背景图片的填充策略',
  'Gaussian blur radius for the background (px)': '背景高斯模糊半径（px）',
  'UI opacity (%); lower values show more of the background': '界面不透明度（%），越低越能透出背景',
  'Seconds each image stays during slideshow': '轮播时每张图片停留的秒数',
  'Slideshow playback order': '轮播播放顺序',

  // appearance.locale
  'UI display language (built-in languages switch instantly; others are pre-translated by AI first).': '应用的界面显示语言（内置语言即时切换，其他语言需要先经 AI 预翻译）。',
  'Unsupported language code': '不支持的语言代码',

  // input.shortcuts
  'Global shortcut bindings (save, find, screenshot, explorer, etc.); values are combo strings like Ctrl+K.': '全局快捷键绑定（保存文档、查找、截图、资源管理器等），值为组合键字符串，如 Ctrl+K。',

  // reminder.sound
  'Schedule reminder ringtone': '日程提醒铃声',
  'Ringtone and volume played when a schedule reminder is due (shared by the schedule page and settings).': '日程到点提醒时播放的铃声与音量（日程页与设置页共用同一份配置）。',
  'Ringtone timbre used for due reminders': '到点提醒使用的铃声音色',
  'preset must be one of SCHEDULE_SOUND_PRESETS': 'preset 必须是 SCHEDULE_SOUND_PRESETS 之一',
  'Learning data is not loaded yet; cannot change the reminder ringtone': '学习数据尚未加载，暂时无法修改提醒铃声',

  // notify.agent
  'No applicable options': '没有可应用的选项',
  'Whether to play a sound when the agent page is in the background and you get a direct reply or a group mention, plus its tone and volume.': '智能体页不在前台时，收到私聊回复或群里 @ 你的消息是否响铃、使用的音色与音量。',
  'Enable sound': '开启提示音',
  'Master switch: no sound when off': '总开关：关闭后收到消息不响铃',
  'Volume': '音量',
  'Volume from 0 to 1; 0 is muted': '0 到 1 之间的音量，0 为静音',
  'Sound tone': '提示音音色',

  // window.closeBehavior
  'Window close behavior': '窗口关闭行为',
  'What happens when clicking close: ask every time, quit directly, or minimize to tray and keep running.': '点击关闭按钮时的行为：每次询问、直接关闭程序，或最小化到系统托盘继续后台运行。',
  'How closing the main window is handled': '关闭主窗口时的处理方式',
  'behavior must be ask, close, or tray': 'behavior 必须是 ask / close / tray 之一',
  'Window close behavior cannot be changed in this environment': '当前环境无法修改窗口关闭行为',

  // ai.default
  'Default model & thinking depth': '默认模型与思考深度',
  'Default model provider, main model, and global thinking effort (low / medium / high / max / none).': '默认使用的模型提供商、主用模型，以及全局思考程度（low / medium / high / max / none）。',
  'Configured provider id; empty means the first configured provider': '已配置的提供商 id；留空表示使用第一个已配置的提供商',
  'Main model id; empty means the provider\'s first model': '主用模型 id；留空表示使用该提供商的第一个模型',
  'Global thinking effort (reasoning depth)': '全局思考深度（推理力度）',

  // ai.search
  'Web search service settings: currently DeepSeek official search; provide a separate API key or reuse the configured DeepSeek provider key.': '联网搜索服务配置：当前支持 DeepSeek 官方搜索，可填独立 API Key 或复用已配置的 DeepSeek 提供商密钥。',
  'Search service': '搜索服务',
  'Search engine vendor': '搜索引擎厂商',
  'DeepSeek official search': 'DeepSeek 官方搜索',
  'Separate API key': '独立 API Key',
  'Empty reuses the configured DeepSeek provider key automatically': '留空表示自动复用已配置的 DeepSeek 提供商密钥',
  'provider only supports deepseek for now': 'provider 目前只支持 deepseek',

  // ai.capabilities
  'System speech': '系统朗读',
  'System built-in': '系统内置',
  'PaddleOCR local model': 'PaddleOCR 本地模型',
  'Auto detect': '自动检测',
  'English': '英语',
  'Japanese': '日语',
  'Korean': '韩语',
  'Capabilities & voice input': '能力接入与语音输入',
  'How TTS, STT, and OCR are integrated, plus microphone noise reduction.': '文字转语音（TTS）、语音转文字（STT）、图文识别（OCR）的接入方式，以及麦克风降噪强度。',
  'Text-to-speech mode': '文字转语音模式',
  'Speech synthesis used for reading aloud / listening': '朗读 / 听讲解使用的语音合成方式',
  'DeepSeek voice': 'DeepSeek 音色',
  'Voice used by the official DeepSeek TTS': 'DeepSeek 官方 TTS 使用的音色',
  'Speech-to-text mode': '语音转文字模式',
  'Recognition engine used for voice input': '语音输入使用的识别方式',
  'Language hint for speech recognition': '语音识别的语言提示',
  'OCR mode': '图文识别模式',
  'Engine used for image text / layout recognition': '图片文字 / 版面识别使用的引擎',
  'OCR level': 'OCR 识别档位',
  'Recognition mode for the official DeepSeek OCR': 'DeepSeek OCR 的识别方式',
  'Microphone noise reduction': '麦克风降噪强度',
  '0–100; higher values are less likely to treat ambient noise as speech': '0–100，越高越不容易把环境噪音当成说话',

  // appearance additions
  'CSS font stack used by the UI (e.g. Microsoft YaHei, sans-serif); empty string follows the system': '界面使用的 CSS 字体栈（例如 Microsoft YaHei, sans-serif）；空字符串表示跟随系统',
  'Global image background switch, single/slideshow mode, image selection, fill mode, blur, UI opacity, and slideshow pacing.': '界面全局图片背景的开关、单张/轮播模式、图片选择、填充方式、模糊、界面透明度与轮播节奏。',
  'Single background image': '单张背景图',
  'Image reference selected in single mode (asset: local asset / preset: built-in wallpaper / https: URL)': '单张模式选中的图片引用（asset: 本地资源 / preset: 内置壁纸 / https: 网络地址）',
  'Slideshow group': '轮播图片组',
  'Active image group id in slideshow mode': '轮播模式当前激活的图片组 id',
  'UI language code (zh / en or another loaded language code)': '界面语言代码（zh / en 或已加载的其他语言代码）',
  'Built-in tone, or custom audio': '内置音色，或 custom 自定义音频',
  'Custom audio path': '自定义音频路径',
  'Local audio file path played when preset is custom': 'preset 为 custom 时播放的本地音频文件路径',
  'Custom audio name': '自定义音频名称',
  'Display name of the custom audio': '自定义音频在界面上的显示名',

  // storage.root
  'Data storage directory': '数据存储目录',
  'Physical root directory for profile, docs, chats and learning graphs; empty restores the default directory.': '个人画像、文档笔记、对话记录与学习图谱所在的物理存储根目录；留空表示恢复默认目录。',
  'Storage directory': '存储目录',
  'Absolute path of the data root; empty restores the default directory (the app reloads from the new directory; old data is kept)': '数据根目录的绝对路径；空字符串表示恢复默认目录（切换后应用会按新目录重新加载，旧目录数据不会被删除）',
  'root must be a string path': 'root 必须是字符串路径',

  // update.preferences
  'Update settings': '更新设置',
  'Whether to check for updates automatically, and whether to receive stable or beta updates.': '是否自动检查更新，以及接收稳定版还是测试版更新。',
  'Check for updates automatically': '自动检查更新',
  'Check for new versions at startup and periodically in the background': '启动时与后台定时检查新版本',
  'Update channel': '更新通道',
  'Stable receives releases only; beta also receives previews': '稳定版只接收正式版本，测试版接收预览版本',
  'Stable': '稳定版',
  'Beta': '测试版',
  'Auto-update cannot be changed in this environment': '当前环境无法修改自动更新开关',
  'channel must be stable or beta': 'channel 必须是 stable / beta 之一',
  'Update channel cannot be changed in this environment': '当前环境无法修改更新通道',
  'Network speed test': '网络测速',
  'Measure current download and upload bandwidth to diagnose slow updates or unreachable routes. Runs only when you click, never automatically.': '测试当前网络的下行与上行带宽，用于排查更新慢、线路不可用等网络问题；仅手动触发，不会自动运行。',
  'Start speed test': '开始测速',
  'Testing...': '测速中…',
  'Testing download and upload speed, please wait...': '正在测试上下行速度，请稍候…',
  'Download': '下行',
  'Upload': '上行',
  'Test failed': '测试失败',
  'Speed test failed: {0}': '测速失败：{0}',
}