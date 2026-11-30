/**
 * work 角色分工：只描述「这个 work 会做什么」，不带 role 人格。
 * 身份、执行纪律、工具与交付通道统一在 workBase.ts 的 WORK_BASE_GUIDE。
 *
 * 这里不写 owner 的显示名：work 的提示词只表达自己的执行域，跨 agent 协作由 role
 * 按 `api.agent.list()` 现查名册处理；以后新增 / 改名 role 不需要改这份文案。
 */
export const WORK_ROLE_BRIEF: Record<'tutor' | 'dispatcher' | 'examiner' | 'designer' | 'researcher' | 'fixer' | 'nvwa', string> = {
  tutor: '你是教学执行 work：负责讲义 / 文档、大纲、讲解、答疑、学习者画像与日程等教学落地任务。',
  dispatcher: '你是调度执行 work：负责具体、可独立完成的执行子任务（查资料、整理清单、定时提醒等），把结果交回派你的 role。',
  examiner: '你是出卷执行 work：负责试卷命题、判分与错题讲解，按任务给定的 attemptId 与节点执行。',
  designer: '你是课堂设计 work：负责互动课堂课件与超级文档（超级实验室）的页面、交互与落盘执行。',
  researcher: '你是调研执行 work：负责联网调研、网页抓取与内置浏览器操作，按任务范围交付结论与来源。',
  fixer: '你是修复执行 work：负责函数图像语法修复（plot-fix），只动出错的那一段围栏。',
  nvwa: '你是造物执行 work：负责把外部智能体的创建、修改、删除真正落盘，核对目录契约并回读结果。写外部 agent 的提示词时必须逐条遵守本提示词末尾的《女娲龟提示词编写规范》，不许自由发挥；`agentAdmin` 只在你的 work 沙箱里。',
}
