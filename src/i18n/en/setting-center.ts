/**
 * English dictionary: Setting module center (settings page tab, chat setting bubble, built-in
 * setting module forms mirroring the regular settings pages).
 */
export default {
  '设置中心': 'Setting center',
  '这里是所有已注册的设置模块：每个模块都有稳定的 id、可被智能体调用的接口签名，以及同一套设置表单。智能体通过 api.setting.list / search 找到模块，再用 api.setting.set 修改时，会在当前聊天里弹出带表单的设置气泡，你也可以直接在气泡里调节。':
    'Every registered setting module is listed here: each has a stable id, a callable interface signature for agents, and one shared settings form. Agents find modules with api.setting.list / search and change them with api.setting.set — a setting bubble with the form pops up in the current chat, where you can also adjust it directly.',
  '还没有注册任何设置模块。': 'No setting modules are registered yet.',
  '调用接口': 'Callable interface',
  '已调整设置：{0}': 'Adjusted setting: {0}',
  '正在应用…': 'Applying…',
  '已生效': 'Applied',
  '应用失败': 'Failed to apply',
  '{0} 调整了设置：{1}': '{0} changed setting: {1}',
  '［设置］': '[Settings]',

  // appearance.theme
  '应用界面的主题配色，可跟随系统浅色/深色，或固定一套纸墨、雅致、暗色主题。':
    'App theme colors: follow the system light/dark mode, or pin a paper-ink, elegant, or dark theme.',
  '主题': 'Theme',
  '界面主题配色': 'UI color theme',
  '界面主题配色；custom 表示用户创建的主题': 'UI color theme; custom means a user-created theme',
  '自定义主题 ID': 'Custom theme ID',
  'theme 为 custom 时必填，可从设置页「我的主题」查看':
    'Required when theme is custom; find it under My themes in Appearance.',
  'theme 必须是内置主题或 custom': 'theme must be a built-in theme or custom',
  'custom 主题需要有效的 customThemeId': 'A custom theme needs a valid customThemeId',

  // appearance.cards
  '牌堆纵深': 'Stack depth',
  '连续消息叠成实体牌堆时的 3D 纵深、翻牌轨迹与弹性手感。':
    '3D depth, flip trajectory, and bounce feel when consecutive messages stack into physical cards.',
  '连续消息叠放的纵深强度（倍率）': 'Depth strength of the message stack (multiplier)',
  '翻牌时旧卡的抽离轨迹': 'Exit trajectory of the old card during a flip',
  '落位动画的速度与回弹手感': 'Speed and bounce feel of the landing animation',
  'cardStackMotion 必须是 arc / peel / fan 之一': 'cardStackMotion must be arc, peel, or fan',
  'cardStackFeel 必须是 soft / crisp / bouncy 之一': 'cardStackFeel must be soft, crisp, or bouncy',

  // appearance.typography
  '全局字体': 'Global font',
  '自定义字体': 'Custom font',
  'UI 字号': 'UI font size',
  '应用的全局字体、UI 字号系数，以及文字描边的开关、颜色与厚度。':
    'Global font, UI font scale, and text stroke toggle, color, and width.',
  '全局 UI 字体大小系数（1 为默认）': 'Global UI font scale (1 is default)',
  '是否给界面文字加描边': 'Whether UI text is outlined',
  '描边颜色（任意 CSS 颜色）': 'Outline color (any CSS color)',
  '描边厚度（em）': 'Outline width (em)',
  '文字描边': 'Text outline',
  '描边颜色': 'Outline color',
  '描边厚度': 'Outline width',
  '全局字体与排版': 'Global font & typography',

  // appearance.background
  '顺序播放': 'Sequential',
  '随机播放': 'Random',
  '启用全局图片背景': 'Enable global image background',
  '全局图片背景': 'Global image background',
  '单张图片': 'Single image',
  '图片组轮播': 'Image group slideshow',
  '填充方式': 'Fill mode',
  '界面透明度': 'UI opacity',
  '背景模糊': 'Background blur',
  '轮播间隔': 'Slideshow interval',
  '轮播顺序': 'Slideshow order',
  '是否显示全局图片背景': 'Whether the global image background is shown',
  '单张图片或图片组轮播': 'Single image or image group slideshow',
  '背景图片的填充策略': 'Fill strategy for the background image',
  '背景高斯模糊半径（px）': 'Gaussian blur radius for the background (px)',
  '界面不透明度（%），越低越能透出背景': 'UI opacity (%); lower values show more of the background',
  '轮播时每张图片停留的秒数': 'Seconds each image stays during slideshow',
  '轮播播放顺序': 'Slideshow playback order',

  // appearance.locale
  '应用的界面显示语言（内置语言即时切换，其他语言需要先经 AI 预翻译）。':
    'UI display language (built-in languages switch instantly; others are pre-translated by AI first).',
  '不支持的语言代码': 'Unsupported language code',

  // input.shortcuts
  '全局快捷键绑定（保存文档、查找、截图、资源管理器等），值为组合键字符串，如 Ctrl+K。':
    'Global shortcut bindings (save, find, screenshot, explorer, etc.); values are combo strings like Ctrl+K.',

  // reminder.sound
  '脉冲': 'Pulse',
  '日程提醒铃声': 'Schedule reminder ringtone',
  '日程到点提醒时播放的铃声与音量（日程页与设置页共用同一份配置）。':
    'Ringtone and volume played when a schedule reminder is due (shared by the schedule page and settings).',
  '到点提醒使用的铃声音色': 'Ringtone timbre used for due reminders',
  'preset 必须是 SCHEDULE_SOUND_PRESETS 之一': 'preset must be one of SCHEDULE_SOUND_PRESETS',
  '学习数据尚未加载，暂时无法修改提醒铃声': 'Learning data is not loaded yet; cannot change the reminder ringtone',

  // notify.agent
  '没有可应用的选项': 'No applicable options',
  '智能体页不在前台时，收到私聊回复或群里 @ 你的消息是否响铃、使用的音色与音量。':
    'Whether to play a sound when the agent page is in the background and you get a direct reply or a group mention, plus its tone and volume.',
  '开启提示音': 'Enable sound',
  '总开关：关闭后收到消息不响铃': 'Master switch: no sound when off',
  '音量': 'Volume',
  '0 到 1 之间的音量，0 为静音': 'Volume from 0 to 1; 0 is muted',
  '提示音音色': 'Sound tone',

  // window.closeBehavior
  '窗口关闭行为': 'Window close behavior',
  '点击关闭按钮时的行为：每次询问、直接关闭程序，或最小化到系统托盘继续后台运行。':
    'What happens when clicking close: ask every time, quit directly, or minimize to tray and keep running.',
  '关闭主窗口时的处理方式': 'How closing the main window is handled',
  'behavior 必须是 ask / close / tray 之一': 'behavior must be ask, close, or tray',
  '当前环境无法修改窗口关闭行为': 'Window close behavior cannot be changed in this environment',

  // ai.default
  '默认模型与思考深度': 'Default model & thinking depth',
  '默认使用的模型提供商、主用模型，以及全局思考程度（low / medium / high / max / none）。':
    'Default model provider, main model, and global thinking effort (low / medium / high / max / none).',
  '已配置的提供商 id；留空表示使用第一个已配置的提供商':
    'Configured provider id; empty means the first configured provider',
  '主用模型 id；留空表示使用该提供商的第一个模型': "Main model id; empty means the provider's first model",
  '全局思考深度（推理力度）': 'Global thinking effort (reasoning depth)',

  // ai.search
  '联网搜索服务配置：当前支持 DeepSeek 官方搜索，可填独立 API Key 或复用已配置的 DeepSeek 提供商密钥。':
    'Web search service settings: currently DeepSeek official search; provide a separate API key or reuse the configured DeepSeek provider key.',
  '搜索服务': 'Search service',
  '搜索引擎厂商': 'Search engine vendor',
  'DeepSeek 官方搜索': 'DeepSeek official search',
  '独立 API Key': 'Separate API key',
  '留空表示自动复用已配置的 DeepSeek 提供商密钥':
    'Empty reuses the configured DeepSeek provider key automatically',
  'provider 目前只支持 deepseek': 'provider only supports deepseek for now',

  // ai.capabilities
  '系统朗读': 'System speech',
  '系统内置': 'System built-in',
  'PaddleOCR 本地模型': 'PaddleOCR local model',
  '自动检测': 'Auto detect',
  '英语': 'English',
  '日语': 'Japanese',
  '韩语': 'Korean',
  '能力接入与语音输入': 'Capabilities & voice input',
  '文字转语音（TTS）、语音转文字（STT）、图文识别（OCR）的接入方式，以及麦克风降噪强度。':
    'How TTS, STT, and OCR are integrated, plus microphone noise reduction.',
  '文字转语音模式': 'Text-to-speech mode',
  '朗读 / 听讲解使用的语音合成方式': 'Speech synthesis used for reading aloud / listening',
  'DeepSeek 音色': 'DeepSeek voice',
  'DeepSeek 官方 TTS 使用的音色': 'Voice used by the official DeepSeek TTS',
  '语音转文字模式': 'Speech-to-text mode',
  '语音输入使用的识别方式': 'Recognition engine used for voice input',
  '语音识别的语言提示': 'Language hint for speech recognition',
  '图文识别模式': 'OCR mode',
  '图片文字 / 版面识别使用的引擎': 'Engine used for image text / layout recognition',
  'OCR 识别档位': 'OCR level',
  'DeepSeek OCR 的识别方式': 'Recognition mode for the official DeepSeek OCR',
  '麦克风降噪强度': 'Microphone noise reduction',
  '0–100，越高越不容易把环境噪音当成说话': '0–100; higher values are less likely to treat ambient noise as speech',

  // appearance additions
  '界面使用的 CSS 字体栈（例如 Microsoft YaHei, sans-serif）；空字符串表示跟随系统':
    'CSS font stack used by the UI (e.g. Microsoft YaHei, sans-serif); empty string follows the system',
  '界面全局图片背景的开关、单张/轮播模式、图片选择、填充方式、模糊、界面透明度与轮播节奏。':
    'Global image background switch, single/slideshow mode, image selection, fill mode, blur, UI opacity, and slideshow pacing.',
  '单张背景图': 'Single background image',
  '单张模式选中的图片引用（asset: 本地资源 / preset: 内置壁纸 / https: 网络地址）':
    'Image reference selected in single mode (asset: local asset / preset: built-in wallpaper / https: URL)',
  '轮播图片组': 'Slideshow group',
  '轮播模式当前激活的图片组 id': 'Active image group id in slideshow mode',
  '界面语言代码（zh / en 或已加载的其他语言代码）': 'UI language code (zh / en or another loaded language code)',
  '内置音色，或 custom 自定义音频': 'Built-in tone, or custom audio',
  '自定义音频路径': 'Custom audio path',
  'preset 为 custom 时播放的本地音频文件路径': 'Local audio file path played when preset is custom',
  '自定义音频名称': 'Custom audio name',
  '自定义音频在界面上的显示名': 'Display name of the custom audio',

  // storage.root
  '数据存储目录': 'Data storage directory',
  '个人画像、文档笔记、对话记录与学习图谱所在的物理存储根目录；留空表示恢复默认目录。':
    'Physical root directory for profile, docs, chats and learning graphs; empty restores the default directory.',
  '存储目录': 'Storage directory',
  '数据根目录的绝对路径；空字符串表示恢复默认目录（切换后应用会按新目录重新加载，旧目录数据不会被删除）':
    'Absolute path of the data root; empty restores the default directory (the app reloads from the new directory; old data is kept)',
  'root 必须是字符串路径': 'root must be a string path',

  // update.preferences
  '更新设置': 'Update settings',
  '是否自动检查更新，以及接收稳定版还是测试版更新。':
    'Whether to check for updates automatically, and whether to receive stable or beta updates.',
  '自动检查更新': 'Check for updates automatically',
  '启动时与后台定时检查新版本': 'Check for new versions at startup and periodically in the background',
  '更新通道': 'Update channel',
  '稳定版只接收正式版本，测试版接收预览版本': 'Stable receives releases only; beta also receives previews',
  '稳定版': 'Stable',
  '测试版': 'Beta',
  '当前环境无法修改自动更新开关': 'Auto-update cannot be changed in this environment',
  'channel 必须是 stable / beta 之一': 'channel must be stable or beta',
  '当前环境无法修改更新通道': 'Update channel cannot be changed in this environment',
  '网络测速': 'Network speed test',
  '测试当前网络的下行与上行带宽，用于排查更新慢、线路不可用等网络问题；仅手动触发，不会自动运行。': 'Measure current download and upload bandwidth to diagnose slow updates or unreachable routes. Runs only when you click, never automatically.',
  '开始测速': 'Start speed test',
  '测速中…': 'Testing...',
  '正在测试上下行速度，请稍候…': 'Testing download and upload speed, please wait...',
  '下行': 'Download',
  '上行': 'Upload',
  '测试失败': 'Test failed',
  '测速失败：{0}': 'Speed test failed: {0}',
}