/**
 * Aggregation entry for the English dictionary: one file per integrated slice (key = the
 * Chinese source string in the UI), merged into one table here.
 *
 * When the same key appears in multiple slices, later imports override earlier ones — all
 * slices must agree on a translation for a given key; scripts/i18n-check.mjs reports
 * inconsistent keys.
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

export const en: Record<string, string> = {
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
}
