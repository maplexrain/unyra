/**
 * 修正分片（audit-agent）：第二轮全量审计（scripts/i18n-audit.mjs）补翻的界面文案。
 * 键是英文原文，值是中文；本分片在聚合入口最后展开，故其值优先。
 */
const fix: Record<string, string> = {
  // ai/ — reasoning-effort tier labels (REASONING_LABEL); 'No reasoning' stands in for 'None',
  // because the 'None' key already means the workflow 'unclaimed' wording
  'No reasoning': '不思考',
  Low: '低',
  High: '高',
  Max: '最高',

  // settings/ — capabilities, defaults, search, appearance, notify, reminder, storage, update, close
  'Recognition language': '识别语言',
  'Thinking depth': '思考程度',
  'Pulse ringtone': '脉冲',
  'Ringtone volume': '铃声音量',

  // user/ — avatar / background error messages and default nickname
  'The current browser does not support processing images': '当前浏览器不支持处理图片',
  'Image is too large; please choose a smaller one': '图片过大，请换一张更小的图片',
  'Avatar save failed': '头像保存失败',
  'Background image save failed': '背景图保存失败',
  'Local user': '本机用户',

  // ai/ — modality labels, preset provider labels / notes / field hints, compat fallbacks
  'Text input': '文本',
  'Image input': '图像',
  'Extra request headers': '额外请求头',
  'Optional, a JSON object. Some gateways require an app identifier or version number.': '选填，JSON 对象。部分网关要求 App 标识或版本号。',
  'ByteDance Ark platform; supports inference endpoints and common LLMs.': '字节跳动方舟平台，支持推理接入点与常用大模型。',
  'Aggregator hosting many open-source models; good value.': '托管多家开源大模型的聚合平台，性价比高。',
  'Aggregate gateway: one Key calls mainstream global models; model names look like vendor/model.': '聚合网关，一个 Key 调用全球主流模型；模型名形如 vendor/model。',
  'OpenAI Official': 'OpenAI 官方',
  'Official models such as GPT-4o, o1, and o3; newer reasoning models use max_completion_tokens.': 'GPT-4o、o1、o3 等官方模型，新版推理模型走 max_completion_tokens。',
  'Optional. Set when belonging to an organization or multiple projects; a JSON object.': '选填。属于组织或多项目时用来指定归属；JSON 对象。',
  'Official API for Claude models; strong in long text and code reasoning.': 'Claude 系列模型官方 API，长文本与代码推理能力强。',
  'Apply at console.anthropic.com; stored on this machine only.': '到 console.anthropic.com 申请；仅保存在本机。',
  "Gemini models via Gemini's OpenAI-compatible endpoint.": 'Gemini 系列模型，走 Gemini 的 OpenAI 兼容端点。',
  'Authorization: Bearer <Key> (the Google AI Studio Key)': 'Authorization: Bearer <Key>（Google AI Studio 的 Key）',
  'xAI Grok series; OpenAI-compatible protocol.': 'xAI Grok 系列，OpenAI 兼容协议。',
  'Ollama local models': 'Ollama 本地模型',
  'Local offline open-source model service; default port 11434.': '本地离线运行的开源模型服务，默认端口 11434。',
  'Usually no API Key needed locally (leave empty)': '本地通常无需 API Key（留空即可）',
  'Leave empty by default for local runs; fill in if reverse-proxy auth is configured.': '本地运行默认留空；若配置了反代鉴权则在此填写。',
  'OpenAI-compatible service': 'OpenAI 兼容服务',
  'Anthropic-compatible service': 'Anthropic 兼容服务',
  'Responses-compatible service': 'Responses 兼容服务',
  'No provider configured': '未配置提供商',

  // shared/ — annotation highlight color labels
  'Warm amber': '暖黄',
  'Light violet': '淡紫',

  // settings/input.shortcuts — built-in shortcut labels and hints (src/lib/shortcuts.ts)
  'Return to previous browsing page': '返回上一浏览页面',
  'Pop node universe': '弹出节点宇宙',
  'Save this document: changes in the source view first go to a staging area; this action writes them into the document (local files write back to the original file)': '保存本文档：源码视图里的改动先进暂存区，本操作才写进文档（本地文件写回原文件）',
  'Open the find bar in the document area; matches are highlighted (supported in preview and source view)': '在文档区打开查找条，命中处高亮（预览与源码视图均支持）',
  'Open the find bar and expand the replace row; replace works in the source view only (preview is read-only)': '打开查找条并展开替换行；替换仅在源码视图可用（预览为只读）',
  'Export this document as a Markdown source file, HTML page, or PDF': '将本文档导出为 Markdown 源文件、HTML 网页或 PDF',
  'Close the tab currently in focus; unsaved changes are still asked about first (the × on the same tab)': '关闭当前焦点所在的标签页；有未保存改动时会先询问（同标签页上的 ×）',
  'Go back through the actual browsing order; pressing repeatedly keeps going back without rearranging the tabs': '按实际浏览顺序回退；连续按下可一直后退，不打乱标签页排列',
  'Toggle the left global floating explorer; the hamburger button in the top bar does the same': '开关左侧全局浮动资源管理器；顶栏的汉堡按钮作用相同',
  'Quickly summon the screenshot tool for region capture, color picking, and annotation': '快速唤出截图工具，用于区域截屏、取色与批注',
  "Pop the current goal's node universe above the document area (overlay, no tab switch); summon with the hotkey or double-click Ctrl, Esc to dismiss": '把当前目标的节点宇宙弹到文档区上方（浮层，不切页签）；用快捷键或双击 Ctrl 唤出，Esc 收回',
  'Open a web tab in the focused pane (built-in browser); if focus is already on a web tab, move the cursor to its address bar': '在焦点格打开网页页签（内置浏览器）；若焦点已在网页页签，则把光标移到其地址栏',
  'Fold the innermost code block containing or wrapping the caret': '折叠包含或包裹插入点的最内层代码块',
  'Unfold the code block containing or covering the caret': '展开包含或覆盖插入点的代码块',
}

export default fix
