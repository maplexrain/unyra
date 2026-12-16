/**
 * English dictionary: user-visible copy for the main process (app menu, tray, native dialogs, error
 * strings sent back to the renderer).
 *
 * Keys are the "Chinese source text" — verbatim identical to the string written in source (including
 * full-width punctuation). The renderer (src/i18n/en) is another dictionary of the same scheme; the
 * two are independent: copy owned by the main process and by the renderer does not overlap.
 * One entry per line; keys containing any non-pure-Han character are quoted; no Chinese appears in
 * values (brand term is Unyra).
 *
 * Note: Chinese constants at module top level (e.g. MODEL_SOURCES.name in voice.ts) are not
 * translated here; wrap them in t() at the use site — top-level evaluation once would freeze the
 * locale.
 */
const dict: Record<string, string> = {
  /* ---------- app/icon.ts: app menu ---------- */
  '编辑': 'Edit',
  '撤销': 'Undo',
  '重做': 'Redo',
  '剪切': 'Cut',
  '复制': 'Copy',
  '粘贴': 'Paste',
  '全选': 'Select All',
  '视图': 'View',
  '重新加载': 'Reload',
  '强制重新加载': 'Force reload',
  '开发者工具': 'Developer tools',
  '实际大小': 'Actual size',
  '放大': 'Zoom in',
  '缩小': 'Zoom out',
  '全屏': 'Full screen',

  /* ---------- app/webSession/guestMenu.ts: web context menu (injected, drawn by the page) ---------- */
  '生成节点': 'Create node',

  /* ---------- app/tray.ts: tray menu and bubbles ---------- */
  '显示主窗口': 'Show main window',
  '收进托盘': 'Hide to tray',
  '退出': 'Quit',
  '归一仍在后台运行': 'Unyra is still running in the background',
  '点托盘图标可以重新打开窗口；右键菜单里可以退出。': 'Click the tray icon to reopen the window; right-click it to quit.',

  /* ---------- app/examWindow.ts ---------- */
  '归一 Unyra · 考试': 'Unyra · Exam',
  '考试窗口打不开': "Couldn't open the exam window",

  /* ---------- app/devConsoleWindow.ts ---------- */
  '归一 Unyra · 开发者控制台': 'Unyra · Developer console',
  '开发者控制台窗口打不开': "Couldn't open the developer console window",
  '只能在主窗口打开开发者控制台': 'The developer console can only be opened from the main window',

  /* ---------- app/ipc.ts: screenshot and export ---------- */
  '没有可用的窗口': 'No available window',
  '截出来是空的': 'The screenshot came out empty',
  '截图失败': 'Screenshot failed',
  '导出': 'Export',
  '全部文件': 'All files',
  '写入失败': 'Write failed',
  '没有可导出的内容': 'Nothing to export',
  '导出 PDF': 'Export PDF',
  'PDF 文档': 'PDF document',
  '导出 PDF 失败': 'PDF export failed',

  /* ---------- pluginExtras.ts: KV and generic HTTP ---------- */
  'KV 键不能为空': 'KV key cannot be empty',
  'KV 键太长（最多 {0} 个字符）': 'KV key is too long (max {0} characters)',
  'KV 键名不合法：{0}': 'Invalid KV key: {0}',
  'KV 文件损坏：{0}': 'The KV file is corrupted: {0}',
  'KV 超过 {0} MB 上限，请改用 data.jsonl': 'KV exceeds the {0} MB limit; use data.jsonl instead',
  'http.request 需要一个请求对象': 'http.request expects a request object',
  '只支持 http(s) 地址': 'Only http(s) URLs are supported',
  '不支持的请求方法：{0}': 'Unsupported request method: {0}',
  '请求体超过 {0} MB 上限': 'Request body exceeds the {0} MB limit',
  '文件路径必须是相对路径': 'File paths must be relative',
  '文件路径不能越出插件目录': 'File paths cannot leave the plugin folder',
  '文件超过 {0} MB 上限': 'The file exceeds the {0} MB limit',
  '插件文件目录超过 {0} MB 上限': 'The plugin files folder exceeds the {0} MB limit',
  '不能写插件根目录': 'Cannot write to the plugin root',
  '不能删除插件根目录': 'Cannot delete the plugin root',
  '未释放的文件句柄太多，请先 release()': 'Too many unreleased file handles; call release() first',
  '文件句柄无效或已过期': 'The file handle is invalid or expired',
  '文件内容必须是字符串': 'File content must be a string',
  '剪贴板内容必须是字符串': 'Clipboard content must be a string',

  /* ---------- Misc ---------- */
  '文件': 'File',
  '第 <span class="pageNumber"></span> / 共 <span class="totalPages"></span> 页': 'Page <span class="pageNumber"></span> of <span class="totalPages"></span>',

  /* ---------- plugins.ts ---------- */
  '插件文件名不合法': 'Invalid plugin file name',
  '这不是一个文件': 'Not a file',
  '插件文件不在了': 'The plugin file is gone',
  '插件标识不合法': 'Invalid plugin id',
  '插件目录建不出来：{0}': "Couldn't create the plugins directory: {0}",
  '插件目录读不出来：{0}': "Couldn't read the plugins directory: {0}",
  '插件文件太大了（{0} KB，上限 {1} KB）': 'The plugin file is too large ({0} KB; the limit is {1} KB)',
  '插件读不出来：{0}': "Couldn't read the plugin: {0}",
  '插件目录缺少 main.js / jsx / ts / tsx': 'The plugin folder has no main.js / jsx / ts / tsx entry',
  'manifest.main 必须指向目录里存在的 main.js / jsx / ts / tsx':
    'manifest.main must point to an existing main.js / jsx / ts / tsx in the folder',
  '插件 id 不合法（必须是 uuid 目录名）': 'Invalid plugin id (it must be a uuid folder name)',
  '插件 id 不合法': 'Invalid plugin id',
  '网页进程 id 不合法': 'Invalid page process id',
  '网页已经关闭': 'The page is already closed',
  '只能读取插件网页的 Cookie': 'Cookies can only be read from the plugin page',
  '这个网页不属于当前插件': 'This page does not belong to the current plugin',
  'Cookie 地址必须是 http(s) 链接': 'The cookie URL must be an http(s) link',
  '读取 Cookie 失败': 'Could not read cookies',
  '插件目录不在了': 'The plugin folder is gone',
  '插件入口不合法': 'Invalid plugin entry',
  '插件入口不是一个文件': 'The plugin entry is not a file',
  '插件入口太大了（{0} KB，上限 {1} KB）': 'The plugin entry is too large ({0} KB; the limit is {1} KB)',
  '插件入口不在了': 'The plugin entry is gone',
  '插件入口读不出来：{0}': "Couldn't read the plugin entry: {0}",
  '插件源码文件太多（上限 {0} 个）': 'Too many plugin source files (limit {0})',
  '插件模块「{0}」太大了（上限 {1} KB）': 'Plugin module "{0}" is too large (limit {1} KB)',
  '插件源码总量太大了（上限 {0} MB）': 'Plugin sources are too large in total (limit {0} MB)',
  '插件模板创建失败：{0}': 'Could not create the plugin template: {0}',
  '插件类型声明写入失败：{0}': 'Could not write the plugin type declarations: {0}',
  '插件没有 package.json': 'The plugin has no package.json',
  'package.json 解析失败：{0}': 'Could not parse package.json: {0}',
  '脚本名不合法': 'Invalid script name',
  'package.json 里没有这个 script': 'package.json has no such script',
  '脚本启动失败：{0}': 'Could not start the script: {0}',
  '脚本执行超时（10 分钟）': 'The script timed out (10 minutes)',
  '脚本退出码：{0}': 'Script exit code: {0}',

  /* ---------- proxy.ts: llm-proxy protocol errors (sent back to the renderer for display) ---------- */
  '请求地址不合法': 'Invalid request URL',
  '不支持的协议：{0}': 'Unsupported protocol: {0}',
  '(没写)': '(missing)',
  '代理目标不在白名单内：{0}。请在设置里保存一次该提供商的配置。': 'The proxy target is not on the allowlist: {0}. Save the provider settings once to allow it.',
  '转发到 {0} 失败：{1}': 'Forwarding to {0} failed: {1}',

  /* ---------- runner.ts: code output and network egress ---------- */
  '键不合法': 'Invalid key',
  '无输出标记不合法（缺 code）': 'Invalid silent mark (missing code)',
  '产物键不合法': 'Invalid artifact key',
  '产物不合法（缺 js 或太大了）': 'Invalid artifact (missing js, or too large)',
  '只能访问 http/https 地址': 'Only http/https URLs are allowed',
  '不支持的方法：{0}': 'Unsupported method: {0}',
  '请求体太大了（上限 1MB）': 'The request body is too large (the limit is 1MB)',
  '请求失败：{0}': 'Request failed: {0}',
  '产物写不进去：{0}': "Couldn't write the artifact cache: {0}",

  /* ---------- web-core.ts / web.ts: web capture ---------- */
  '这个地址读不出来——要写成 https://example.com/page 这样的完整地址': "Couldn't parse this URL — use a complete address like https://example.com/page",
  '只支持 http / https 地址': 'Only http / https URLs are supported',
  '地址里没有主机名': 'The URL has no host name',
  '不能抓本机与内网地址（{0}）': "Local and private-network addresses can't be fetched ({0})",
  '这个地址回了 {0}（{1}）': 'The address returned {0} ({1})',
  '这不是能读的网页（{0}）：只读 HTML 与纯文本': "This isn't a readable web page ({0}): only HTML and plain text",
  '抓取超时（超过 {0} 秒）：这个站点太慢或连不上': 'Fetching timed out (over {0} s): the site is too slow or unreachable',
  '抓取失败：{0}': 'Fetching failed: {0}',
  /* web.ts fetchBinary (byte-fetch channel for api.see: images / PDFs) */
  '抓取的内容超过 {0}MB 上限': 'The fetched content is over the {0} MB limit',
  '内容字节编码失败': 'Failed to encode the fetched bytes',

  /* ---------- storage/files.ts ---------- */
  '路径不合法': 'Invalid path',
  '不能移动数据根目录': "The data root directory can't be moved",
  '不能移动到数据根目录': "The destination can't be the data root directory",
  '目标目录不能在源目录之内': "The destination directory can't be inside the source directory",
  '目标已存在': 'The destination already exists',
  '不能删除数据根目录': "The data root directory can't be deleted",
  '同名文件或目录已存在': 'A file or directory with the same name already exists',
  '文件尚未写入磁盘': "The file hasn't been written to disk yet",
  'YAML 解析失败：{0}': "Couldn't parse the YAML: {0}",
  'YAML 序列化失败：{0}': "Couldn't serialize the YAML: {0}",

  /* ---------- storage/local.ts ---------- */
  '这个文件类型不能在这里打开（只支持 md / txt / html）': "This file type can't be opened here (only md / txt / html)",
  '这个文件类型不能在这里编辑（文本类：md / txt / 代码等；媒体文件会自动进预览）': "This file type can't be edited here (text files like md / txt / code; media files open in preview automatically)",
  '这个文件类型不能在这里预览': "This file type can't be previewed here",
  '文件太大（超过 200MB），用系统播放器打开吧': 'The file is too large (over 200 MB); open it with your system player instead',
  '文件不在了（可能已被移动或删除）': 'The file is gone (it may have been moved or deleted)',
  '读取失败': 'Failed to read',
  '这个文件类型不能在这里保存': "This file type can't be saved here",
  '保存失败（文件可能被占用或没有写权限）': 'Save failed (the file may be locked, or you lack write permission)',
  '文件正被其他程序打开（例如 WPS / Word），请关闭它后重试':
    'The file is open in another program (e.g. WPS / Word). Close it and try again.',
  '没有写入权限，或文件正被其他程序占用': 'No write permission, or the file is in use by another program',
  '文件所在位置是只读的': 'The file location is read-only',
  '磁盘空间不足，保存失败': 'Not enough disk space; save failed',
  '保存失败（{0}）': 'Save failed ({0})',
  '文件太大（超过 200MB），用系统应用打开吧': 'The file is too large (over 200 MB); open it with your system app instead',
  '保存失败：没有拿到文档内容': "Save failed: the document content wasn't received",
  '文件太大（超过 200MB），保存失败': 'The file is too large (over 200 MB); save failed',
  '路径不对': 'Invalid path',
  '打开本地文件': 'Open local file',
  '文本文件': 'Text files',

  /* ---------- storage/attach.ts ---------- */
  '路径无效': 'Invalid path',
  '文件超过 32MB，压小一点再发': 'The file is over 32MB; make it smaller before sending',
  '选择要发给超级导师的文件': 'Choose files to send to Super Tutor',

  /* ---------- storage/binary.ts ---------- */
  '只允许写入图片文件': 'Only image files can be written here',
  '图片内容不合法': 'Invalid image data',
  '图片内容不是 base64 data URL': 'The image data is not a base64 data URL',
  '图片内容为空': 'The image data is empty',
  '图片超过 16MB': 'The image is over 16MB',
  '只允许读取图片文件': 'Only image files can be read here',
  '内容不合法': 'Invalid data',
  '内容不是 base64 data URL': 'The data is not a base64 data URL',
  '内容为空': 'The data is empty',
  '文件超过 32MB': 'The file is over 32MB',

  /* ---------- storage/settings.ts ---------- */
  '选择用户数据存储位置': 'Choose where to store your data',
  '目录不可写：{0}': "The directory isn't writable: {0}",
  '设置未能保存：{0}': "The settings couldn't be saved: {0}",

  /* ---------- voice.ts: speech model (SenseVoiceSmall) and recognition ---------- */
  'HuggingFace 官方': 'HuggingFace (official)',
  'hf-mirror 镜像': 'hf-mirror (mirror)',
  '备用源': 'a fallback source',
  '已经在下一次了': 'A download is already in progress',
  '正在下载 {0}…': 'Downloading {0}…',
  '正在从{0}下载 {1}…': 'Downloading {1} from {0}…',
  '{0} 只下回来 {1} MB（应有 {2} MB），不像是完整文件': '{0} came down at only {1} MB (expected {2} MB) — that does not look like a complete file',
  '已取消': 'Canceled',
  '{0}：{1}': '{0}: {1}',
  '；': '; ',
  '每个下载源都不通——{0}。也可以在这台机器上用「用本机文件」挑一份下好的模型目录': 'None of the download sources worked — {0}. You can also point "Use a local file" at a model you already have on this machine.',
  '选择 SenseVoice 模型（model.int8.onnx）': 'Choose the SenseVoice model (model.int8.onnx)',
  'ONNX 模型': 'ONNX model',
  '这个文件只有 {0} MB，int8 的 SenseVoice 应该接近 {1} MB': 'This file is only {0} MB; the int8 SenseVoice model should be close to {1} MB',
  '同一个目录里没有找到 tokens.txt——两份文件要放在一起': 'No tokens.txt next to it — the two files have to sit in the same folder',
  '复制失败': 'Copy failed',
  '删除失败': 'Delete failed',
  '还没下载语音模型': 'The speech model has not been downloaded yet',
  '这段录音是空的': 'That recording is empty',
  '识别失败：{0}': 'Recognition failed: {0}',
  /* ---------- video-net.ts: video learning (experimental) ---------- */
  '数据目录不能放在软件安装目录里：更新软件时安装目录会被整个清空，数据会一并删除。请选择安装目录之外的位置。':
    'The data directory cannot be inside the installation folder: updates wipe that folder and your data with it. Pick a location outside it.',
  '数据目录不能包含软件安装目录：更新时安装目录会被整个清空，数据同样危在旦夕。请把两者分开存放。':
    'The data directory cannot contain the installation folder: updates wipe that folder. Keep them separate.',
  '插件配置读不出来：{0}': 'Could not read plugin settings: {0}',
  '插件配置写不进去：{0}': 'Could not write plugin settings: {0}',
  '数据目录在软件安装目录内，更新会把它一并删除。请先到「设置 → 存储」把数据目录迁出安装目录，再回来更新。':
    'Your data directory is inside the installation folder and an update would delete it. Move it out (Settings → Storage) first, then update.',
  '这不是可请求的地址：只支持 http(s)': 'This is not a requestable address: only http(s) is allowed',
  '请求超时（{0} 秒）：{1}': 'Request timed out ({0} s): {1}',
  '这不是可播放的地址：只支持 http(s)': 'This is not a playable address: only http(s) is allowed',
}

export default dict
