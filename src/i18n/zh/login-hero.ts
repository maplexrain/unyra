/**
 * 中文词典分片（login-hero.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
export default {
  'Exploratory learning': '探索式学习',
  'Start from a question,': '从一个问题出发，',
  'and grow a network of knowledge.': '把知识连成网。',
  'Goals, concepts, lecture notes, practice and classroom — step by step they grow into a knowledge network of your own.': '目标、概念、讲义、练习与课堂，一步步连成属于你的知识网络。',
  'Lecture notes': '讲义',
  'Practice': '练习',
  'Goal-driven': '目标驱动',
  'Knowledge network': '知识网络',
  'Switch language': '切换语言',
  'Pick an explorer to continue, or start a new journey.': '选择一个探索者继续，或开启新的旅程。',
  'Sign-in method': '登录方式',
  'Enter Unyra': '进入 Unyra',
  'Unyra logo': 'Unyra 标志',
} as const