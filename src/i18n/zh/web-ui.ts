/**
 * 中文词典分片（web-ui.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
const dict: Record<string, string> = {
  'Opens a web tab (built-in browser) in the focused pane; if a web tab is already active, moves the cursor into its address bar': '在焦点格里开一个网页页签（内置浏览器）；焦点已经在网页页签上时，把光标挪到它的地址栏',
  ', or ': '，或',
  'open a web page': '打开一个网页',
  'Search or enter address': '搜索或输入网址',
  'Forward': '前进',
  'Stop loading': '停止加载',
  'Inspect element': '检查元素',
  'Open in system browser': '在系统浏览器打开',
  'Type an address above and press Enter': '在上方输入网址，回车打开',
  'This page could not be loaded': '无法打开这个地址',
  'This page crashed': '这个页面崩溃了',
  'Retry': '重试',
  'Open in a tab': '在页签中打开',
  'Opened in a tab': '已在页签中打开',
  'This page is open in a tab.': '这个页面已在页签中打开。',
  'Loading…': '加载中…',
  'Closed': '已关闭',
  'Continue': '继续',
  'Waiting…': '等待中…',
  'The agent controls this page': '当前由智能体控制这个页面',
  'You control this page — the agent is paused here': '当前由你控制这个页面，智能体在这里暂停',
  'Take control': '取得控制权',
  'Return control': '归还控制权',
  'Takeover requested — the agent is pausing': '已请求接管，智能体正在暂停',
  'Waiting for you — the agent is parked until you continue': '等你在页面上完成操作，智能体已暂停',
  'This page is closed; only the last screenshot is kept.': '这个页面已关闭，只保留最后一张截图。',
  'The agent is parked; Continue (or sending a message) resumes it.': '智能体已暂停：点继续或直接发消息，它就会接着做。',
  'Take control of this page?': '要取得这个页面的控制权吗？',
  'The agent is driving this page right now. Taking control pauses the agent after the current step; you can return control when you are done.': '这个页面当前由智能体操作。取得控制权后，智能体会在当前步骤结束后暂停；完成后你可以归还控制权。',
}

export default dict
