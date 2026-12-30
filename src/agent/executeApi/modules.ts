/**
 * Built-in execute API business modules.
 *
 * Each entry is a business pack: it owns its callable api methods and optional hooks. The
 * execute kernel only sees the resulting module list; adding an external API pack means adding
 * a module here (or passing it via SandboxOptions.apiModules / registerExecuteApiModule), never
 * editing the kernel.
 */
import type { ExecuteApiModule } from '../sandbox/core/contract'
import { installAgentModule } from '../sandbox/api/agent'
import { installAgentScheduleModule } from '../sandbox/api/agentSchedule'
import { installBrowserModule } from '../sandbox/api/browser'
import { installClassroomModule } from '../sandbox/api/classroom'
import { installDesignModule } from '../sandbox/api/design'
import { installFilesModule } from '../sandbox/api/files'
import { installHostModule } from '../sandbox/api/host'
import { installLearnModule } from '../sandbox/api/learn'
import { installMcpModule } from '../sandbox/api/mcp'
import { registerV4NodeApi } from '../sandbox/api/node'
import { installPathListModule } from '../sandbox/api/pathList'
import { installProcessModule } from '../sandbox/api/process'
import { installRelayModule } from '../sandbox/api/relay'
import { installRoleWorkModule } from '../sandbox/api/roleWork'
import { installSeeModule } from '../sandbox/api/see'
import { installSettingModule } from '../sandbox/api/setting'
import { installUiModule } from '../sandbox/api/ui'
import { createUiDomInterceptor } from '../sandbox/api/uiDom'
import { installWebModule } from '../sandbox/api/web'
import { learningPolicyModule } from './learningPolicy'

export const builtinExecuteApiModules: readonly ExecuteApiModule[] = [
  {
    id: 'relay',
    requires: 'goal',
    install(ctx) {
      const store = installRelayModule(ctx)
      ctx.provide('relay', store)
    },
  },
  { id: 'agent', install: installAgentModule },
  { id: 'learn', install: installLearnModule },
  { id: 'web', install: installWebModule },
  { id: 'browser', install: installBrowserModule },
  { id: 'host', install: installHostModule },
  { id: 'see', install: installSeeModule },
  {
    id: 'ui',
    install: installUiModule,
    createInterceptor: (runtime) => createUiDomInterceptor(runtime),
  },
  { id: 'roleWork', install: installRoleWorkModule },
  { id: 'setting', install: installSettingModule },
  { id: 'agentSchedule', install: installAgentScheduleModule },
  { id: 'files', install: installFilesModule },
  { id: 'pathList', install: installPathListModule },
  { id: 'process', install: installProcessModule },
  { id: 'mcp', install: installMcpModule },
  { id: 'classroom', requires: 'goal', install: installClassroomModule },
  { id: 'design', requires: 'goal', install: installDesignModule },
  {
    id: 'node',
    requires: 'goal',
    install(ctx) {
      const host = ctx.service<import('../sandbox/types').V4NodeHost>('nodes')
      registerV4NodeApi(ctx.api, host, ctx.log)
    },
  },
  learningPolicyModule,
]
