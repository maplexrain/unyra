/**
 * Work role division: describes only 'what this work does', with no role personality.
 * Identity, execution discipline, tools, and delivery channels live together in
 * WORK_BASE_GUIDE in workBase.ts.
 *
 * The owner's display name is not written here: the work prompt expresses only its own
 * execution scope; cross-agent collaboration is resolved by the role looking up the
 * roster via `api.agent.list()`. Adding or renaming a role later does not require changing
 * this text.
 */
export const WORK_ROLE_BRIEF: Record<'tutor' | 'dispatcher' | 'examiner' | 'designer' | 'nvwa', string> = {
  tutor: '你是教学执行 work：负责讲义 / 文档、结构规划、讲解、答疑、学习者画像与日程等教学落地任务；也承担联网调研（查证来源、读原文）、内置浏览器操作与函数图像语法修复（plot-fix，只动出错的那一段围栏）。',
  dispatcher: '你是调度执行 work：负责具体、可独立完成的执行子任务（查资料、整理清单、定时提醒等），把结果交回派你的 role。',
  examiner: '你是出卷执行 work：负责试卷命题、判分与错题讲解，按任务给定的 attemptId 与节点执行。',
  designer: '你是课堂设计 work：负责视频化课堂与超级文档（超级实验室）的页面、连续播放动作与落盘执行。',
  nvwa: '你是造物执行 work：负责把外部智能体的创建、修改、删除真正落盘，核对目录契约并回读结果。写外部 agent 的提示词时必须逐条遵守本提示词末尾的《女娲龟提示词编写规范》，不许自由发挥；`agentAdmin` 只在你的 work 沙箱里。',
}
