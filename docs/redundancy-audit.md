# 冗余代码审计与清理

> 对象：`src/` `electron/` `shared/`（1,352 个 `.ts/.tsx/.css`，275,139 行；口径与 `scripts/checkFileSize.mjs` 一致）
> 方法：从真实入口（`index.html` → `src/main.tsx`、`electron/main.ts`、`electron/preload.ts`、构建脚本入口）做 import 图可达性分析，再用「模块说明符命中 + 导出符号外部引用数」二次核对，避免把路径字符串动态加载的文件误判为死代码。

## 一、结论：本次删掉 27 个文件、5,447 行

可删的判据是三条同时成立：没有任何文件 import 它（入度 0）、它导出的符号在别的文件里出现 0 次、文件没有未提交改动（可随时 `git restore` 回来）。

| 文件 | 行 | 为什么是死的 |
| --- | --- | --- |
| `src/components/learn/GoalParticles.tsx` | 669 | 入度 0，`GoalParticles` 全仓 0 引用 |
| `src/components/learn/explorer/RowMenu.tsx` | 553 | 老知识树的右键菜单，只被同样死掉的行组件引用 |
| `src/components/learn/explorer/WorkspaceRow.tsx` | 496 | 老知识树的「工作区」目录行，入口已换成 `resource-explorer/` |
| `src/components/learn/explorer/NodeRow.tsx` | 474 | 老知识树的节点行，入口已换成 `resource-explorer/` |
| `src/components/learn/explorer/DocRow.tsx` | 331 | 老知识树的文档行（`DocRow`/`NoteRenameRow`/`ExamList`），只被 `NodeRow`/`WorkspaceRow` 引用；随文件一并丢弃的那行「试卷副本 → 作答记录」文案改动见下方说明 |
| `src/components/learn/explorer/useTreeExpand.ts` | 78 | 老知识树的展开状态，随树一起下线 |
| `src/learn/webDocs.ts` | 290 | 与 `learn/webSearch.ts` 的 `fetchForAgent` 重名双实现；实际接线走 `webSearch` + `learn/web/browserOps` |
| `src/components/learn/agent-team/MarkdownSyntaxViewer.tsx` | 298 | 只被同样死掉的 `AgentPromptSectionsView` 引用 |
| `src/components/learn/agent-team/AgentPromptSectionsView.tsx` | 272 | 入度 0，设置页已换成 `AgentSettingsView` 的实现 |
| `src/components/agent-settings/ExternalAgentsPanel.tsx` | 137 | 入度 0；外部智能体入口在 `learn/agent-team/` 下另有一套 |
| `src/lib/web/dom.ts` | 115 | 唯一引用方是上面那个死的 `webDocs.ts` |
| `src/components/learn/workspace/SideWebPreview.tsx` | 105 | 入度 0；网页副栏走 `web/` 目录下的实现 |
| `src/components/icons.tsx` | 101 | 4 个图标 `OpenLocalIcon` / `ExportIcon` / `NewChatIcon` / `NewGoalIcon` 全仓无人 import（只剩注释提及） |
| `src/video/export.ts` | 63 | `tests/videoRefactorAndTabOverlay.test.ts` 里有一条断言**要求**实现中不出现 `buildPagesMarkdown`，即该模块是被显式废掉的旧路径 |
| `src/components/learn/RollingDigits.tsx` | 60 | 入度 0，仅 `docs/performance.md` 的历史列表里留了个名字 |
| `src/components/learn/workspace/drag.ts` | 51 | 4 个导出全 0 引用，纯几何函数已被 `paneDragGeometry.ts` 取代 |
| `src/components/learn/FocusIcon.tsx` | 37 | 入度 0 |
| `src/learn/classroom/listing.ts` | 30 | 入度 0，导航段逻辑已并入 `learn/v4/kinds/classroom.ts` |
| `src/lib/userActivity.ts` | 28 | 入度 0，空闲判定改在 `agent/sandbox/limits.ts` |
| `src/lib/migration/_legacy/types/*`（8 个文件） | 1,264 | 只被 `_legacy` 内部 `import type ... from '../types'` 引用，而该目录**没有 `index.ts`**，说明符根本解析不到；引用方全带 `@ts-nocheck`，于是编译期也从不检查 |

合计 27 个文件，`src` 从 250,054 行 / 1,226 个文件降到 **244,607 行 / 1,199 个文件**（−5,447 行，−2.2%）。

安全网：`npm run build` ✓、`tsc -b --force` ✓、`npm run size:check` ✓、`npm run lint` 0 error / 304 warning。单测 3,236 条里 19 条失败，与清理前完全同一批，全部落在划词菜单与注解浮层（`shared/selectionMenuDefs.ts`、`shared/annotationTipDefs.ts`、`shared/webMarks.ts` 这三个文件当前有未提交改动），与本次删除无关。

## 二、刻意没动的两块（需要你拍板）

1. **`learn/ops/` 3 个文件 / 294 行**：`host.ts`、`work.ts`、`workflow.ts` 的 `createHostOps` / `createWorkOps` / `createWorkflowOps` 全仓 0 引用，但都是 12-12～12-14 刚写的，看起来是没接完线的重构；同目录 `assemble.ts`/`chat.ts`/`exam.ts` 是活的，删掉会打断在途改动。
2. **`src/learn/ai/executeGuide.ts`（55 行）**：同样是 0 引用，但 `docs/architecture.md`、`docs/sandbox-api.md`、`docs/prompt-modules.md` 三处把它当作「API 用法说明的唯一落点」在指路，删文件会让文档指空。要么补接线，要么连文档一起改。

> 老知识树那 5 个文件已按用户确认删除。`DocRow.tsx` 里那行未提交的文案改动（「打开这一次的试卷副本」→「打开这一次的作答记录」）随文件一起丢弃——它落在死代码里，界面上本来也不生效；同一句话的英文 key 仍留在 `src/i18n/en/learn-views.ts:174`，若将来要改这条文案，记得连 key 一起改。

## 三、还没清的四类系统性冗余

### 3.1 过度导出：1,065 个符号（最大的一块）

- **525 个类型声明**（354 个文件）和 **540 个值声明**（240 个文件）只在本文件里用得到，却都带着 `export`。典型：`lib/nodeLink.ts` 16 个、`learn/webSearch.ts` 16 个、`lib/appearance.ts` 16 个、`learn/memory.ts` 15 个。
- 另有 **237 个导出彻底无人引用**（28 个在未提交文件里），属于真死符号。
- 影响：模块对外承诺的 API 面被放大了近一倍，读代码时没法从 `export` 判断「谁在用」。这不是压缩体积的问题（类型会被擦除），是**认知负担**问题。
- 已备好一份可直接执行的清单与脚本（`scratch/plan-unexport.mjs`，产出 `scratch/unexport-plan.json`，按「去 `export` 关键字」处理，逐文件可回滚）；因为要动 354 个文件，建议单独一个纯机械 PR，别和功能改动混在一起。

### 3.2 重复实现

跨文件同名实现 **192 组**，其中一部分是合理的局部小工具（`clamp`、`isRecord`），但下面这些是真重复：

| 重复内容 | 位置 | 规模 |
| --- | --- | --- |
| `emit`（事件总线式 broadcaster） | `agent/externalAgentStore.ts`、`mcpConfig.ts`、`promptFileStore.ts`、`skillStore.ts` 等 12 处 | 每处 8–15 行 |
| 迁移脚本的「节点 → 文件」计划构建 | `migration/notesToFiles.ts` 203-226 ↔ `examsToFiles.ts` 190-213 ↔ `superdocsClassroomsToFiles.ts` 314-337 | ~24 行 ×3 |
| 课程 XML 与试卷 XML 的解析前处理 | `learn/classroom/xml.ts` 65-80、143-163、276-296 ↔ `learn/exam/xml.ts` | ~22 行 ×3 |
| 插件骨架的读写配置 | `shared/pluginScaffold.ts` 130-145、151-166、319-344 ↔ `src/lib/pluginApi.ts` | ~22 行 ×3 |
| 文档查看器的页壳（加载态 / 错误态 / 工具栏） | `docx/DocxDocView.tsx` 45-99 ↔ `epub/EpubDocView.tsx` | ~22 行 |
| 迁移层与运行时的数据模型 | `_legacy/types/*` ↔ `learn/types/*` | 有意保留的冻结副本，不要合并 |

建议只收前四条中**同一域**的重复（迁移三件套、两个 XML、两个插件 API）；`docx/epub/pptx` 那三个查看器差异大于共性，抽公共壳容易抽出一个谁都不像的组件，性价比低。

### 3.3 体积：1 个超硬限、38 个贴着上限

- `src/components/learn/LearnWorkspace.tsx` **1,618 行**，是仓库里唯一突破 AGENTS.md 1,000 行硬限的文件，靠 `scripts/fileSizeBaseline.json` 台账豁免至今。
- 700–1,000 行的还有 **38 个**（`agent/work/manager.ts` 999、`GroupChatPanel.tsx` 999、`ai/settings.ts` 994、`i18n/en/shell-ui.ts` 983、`styles/motion.css` 981…）。
- 其中 `LearnWorkspace` 值得优先处理：它不是「一个组件长」，而是**工作区总装线**（页签、拖拽、面板、快捷键、保存流程全在一个文件里），最接近 AGENTS.md 描述的「新逻辑持续堆进同一个臃肿文件」的模式。

### 3.4 依赖与磁盘

- `package.json` 里 **3 个依赖没人 import**：`@codemirror/search`、`@codemirror/streamparser`、`yjs`（`hono` / `@hono/node-server` 在 `server/` 里有用，`@types/qrcode` 是 `qrcode` 的类型）。`yjs` 未接线的协同能力如果短期不上，建议摘掉。
- 仓库目录里躺着 **4.2 GB** 构建/发布产物（`release/` 2.1 GB、`release-build-0.6.6` 与 `0.6.7` 各 521 MB、`release-tmp` 515 MB、`release-v0.6.2` 515 MB）和 **54 MB** 根目录日志（`probe-tmp.log` 一个就 54 MB）。这些都被 `.gitignore` 覆盖，不影响版本库，纯粹占盘，需要时可直接删。

## 四、建议的处理顺序

1. 先确认第二节两块去留（`learn/ops/` 的在途重构、`executeGuide.ts` 与三份文档的关系）。死文件这一层已经清完，剩下的都是**有活的引用方、只是接错线或没接线**。
2. 再单独提一个机械 PR 做「去多余 export」，只跑 `tsc -b` + `lint` + `build` 验收，不看逻辑。
3. `LearnWorkspace` 单独一轮拆分，按域切（页签 / 拖拽 / 面板 / 保存），每步跑 `npm run build` + `size:check`。
4. 重复实现按「迁移三件套 → 两个 XML → 插件 API」顺序收，每次只收一处并跑对应测试。
5. `npm uninstall @codemirror/search @codemirror/streamparser yjs`，跑 `build` 确认。

## 五、怎么复核这份结论

审计脚本在 `scratch/`（不进版本库）：

```powershell
node scratch/scan-graph.mjs      # 孤儿文件 + 无外部引用的导出符号
node scratch/dead-closure.mjs    # 入度与死代码闭包
node scratch/verify-imports.mjs <文件…>   # 精确核对某个模块说明符是否真的没人 import
node scratch/dup-blocks.mjs 14   # 跨文件重复块（14 行窗口）
node scratch/plan-unexport.mjs   # 生成「去多余 export」清单
```

判据的边界：`electron/guestPreload.ts`、`src/lib/voice/pcm-worklet.js` 这类靠**路径字符串**加载的文件入度天然为 0，已人工排除；`src/types/*.d.ts` 是全局声明，不算死文件。