/**
 * 聚合入口：中文词典。一个分片对应一块界面，键是 UI 的英文原文（源码里写的那份），值中文。
 *
 * 与旧的英文词典方向相反：英文是源码原文，en 档零查表；zh 档查这张表，查不到原样显示英文。
 * 同一英文键出现在多个分片时，后面的覆盖前面的；所有分片对该键的中文应保持一致。
 */
import agentUi from './agent-ui'
import agentNames from './agent-names'
import coverage from './coverage'
import coverageMore from './coverage-more'
import coveragePages from './coverage-pages'
import coverageCatalog from './coverage-catalog'
import coverageExtra from './coverage-extra'
import examUi from './exam-ui'
import promptUi from './prompt-ui'
import learnShell from './learn-shell'
import learnViews from './learn-views'
import localeAi from './locale-ai'
import titleAttrs from './title-attrs'
import designDocCatalog from './design-doc-catalog'
import designClassroomCatalog from './design-classroom-catalog'
import designUi from './design-ui'
import structureTour from './structure-tour'
import agentSettingsExtra from './agent-settings-extra'
import agentPush from './agent-push'
import settingCenter from './setting-center'
import lanLink from './lan-link'
import mobileChat from './mobile-chat'
import fixAgentCore from './fix-agent-core'
import fixAgentUi from './fix-agent-ui'
import fixExam from './fix-exam'
import fixWeb from './fix-web'
import fixWork from './fix-work'
import fixCollisions from './fix-collisions'
import fixLeftovers from './fix-leftovers'
import fix2Components from './fix2-components'
import fix2Lib from './fix2-lib'
import fix2Learn from './fix2-learn'
import fix2Agent from './fix2-agent'
import fix2Main from './fix2-main'
import fix3Agent from './fix3-agent'
import fix3LearnSub from './fix3-learn-sub'
import fix3LearnCore from './fix3-learn-core'
import fix3Components from './fix3-components'
import fix3Electron from './fix3-electron'
import fix4Goal from './fix4-goal'
import fix4Theme from './fix4-theme'
import fix5Leftovers from './fix5-leftovers'
import fix5AgentSettings from './fix5-agent-settings'
import fix5Explorer from './fix5-explorer'
import fix5UserInfo from './fix5-userinfo'
import fix5Links from './fix5-links'
import libUi from './lib-ui'
import plugins from './plugins'
import notifyUi from './notify-ui'
import scheduleUi from './schedule-ui'
import shellUi from './shell-ui'
import openbookUi from './openbook-ui'
import themeUi from './theme-ui'
import loginHero from './login-hero'
import stores from './stores'
import usageUi from './usage-ui'
import videoUi from './video-ui'
import webUi from './web-ui'
import workflows from './workflows'

export const zh: Record<string, string> = {
  ...agentUi,
  ...agentNames,
  ...learnShell,
  ...learnViews,
  ...libUi,
  ...plugins,
  ...notifyUi,
  ...scheduleUi,
  ...shellUi,
  ...openbookUi,
  ...themeUi,
  ...loginHero,
  ...stores,
  ...usageUi,
  ...videoUi,
  ...webUi,
  ...workflows,
  ...coverage,
  ...coverageMore,
  ...coveragePages,
  ...coverageCatalog,
  ...coverageExtra,
  ...examUi,
  ...promptUi,
  ...localeAi,
  ...titleAttrs,
  ...designDocCatalog,
  ...designClassroomCatalog,
  ...designUi,
  ...structureTour,
  ...agentSettingsExtra,
  ...agentPush,
  ...settingCenter,
  ...lanLink,
  ...mobileChat,
  // 修正分片放最后：同一英文键在不同调用点需要不同中文时，这里补的精确键 / 覆盖译文优先
  ...fixAgentCore,
  ...fixAgentUi,
  ...fixExam,
  ...fixWeb,
  ...fixWork,
  ...fixCollisions,
  ...fixLeftovers,
  // 第二轮全量审计（scripts/i18n-audit.mjs）补翻的界面文案
  ...fix2Components,
  ...fix2Lib,
  ...fix2Learn,
  ...fix2Agent,
  ...fix2Main,
  // 第三轮全量反转（口径：除品牌名外源码不留中文）——按域分片
  ...fix3Agent,
  ...fix3LearnSub,
  ...fix3LearnCore,
  ...fix3Components,
  ...fix3Electron,
  // 第四轮：新建目标默认名 / 主题短码
  ...fix4Goal,
  ...fix4Theme,
  // 第五轮：遗留裁决 + 智能体设置气泡 / 资源管理器打开目录 / 用户头像 api / 本地链接协议
  ...fix5Leftovers,
  ...fix5AgentSettings,
  ...fix5Explorer,
  ...fix5UserInfo,
  ...fix5Links,
}