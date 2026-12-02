/**
 * execute 沙箱的 api 目录：**从 apiRegistry 派生**，不再手工维护第二份名单。
 *
 * 消费方是 work 的 apiBrief（work/groups，把该面可用的签名渲染成 execute 参数说明）、
 * role 提示词的工作流委派摘要，以及外部智能体的 api 组校验。注册表是唯一入口：
 * 签名、用法、示例都在 `sandbox/apiRegistry.ts` 里，这里只做一次投影。
 */
import { catalogGroups } from './sandbox/apiRegistry'

export interface ApiEntry {
  name: string
  signature: string
  summary: string
}

export interface ApiGroup {
  key: string
  label: string
  intro: string
  items: ApiEntry[]
}

/** 设置页与 work brief 共用的目录视图（与 Worker 名单同源，探针对账） */
export const SANDBOX_API_CATALOG: ApiGroup[] = catalogGroups().map((group) => ({
  key: group.key,
  label: group.label,
  intro: group.intro,
  items: group.items,
}))
