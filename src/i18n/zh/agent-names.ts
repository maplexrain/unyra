/**
 * 中文词典分片（agent-names.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
const agentNames: Record<string, string> = {
  'TutorTurtle': '导师龟',
  'QuizTurtle': '做题龟',
  'DesignTurtle': '设计龟',
  'AgentCreator': '创建Agent',
  'Agent creation · custom agents': '创建智能体 · 定制新角色',
  'Describe the agent you want, and I will create it for you': '描述你想要的智能体，我来为你创建',
  'Speech bubble': '对话气泡',
  'Tutor cap': '导师帽',
  'Robot': '机器人',
  'Book': '书本',
  'Flask': '实验瓶',
  'Compass': '指南针',
  'Inspiration': '灵感',
  'Thought': '思维',
  'Wrench': '扳手',
  'Palette': '调色盘',
  'Route': '路线',
  'Defaults to the user profile': '默认跟随用户画像',
}

export default agentNames