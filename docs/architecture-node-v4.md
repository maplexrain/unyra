# 节点架构 V4：单表、纯图核、增量落盘

本文只描述当前代码里的真实结构与符号名。改动架构时先改这里，再改代码。

## 1. 核心数据模型

整个学习库只有一张节点表和一张边表，9 种节点（`doc / outline / note / superdoc / exam / video / project / file / classroom`）同构存放。

```ts
interface LearnStore {
  version: 2                     // 磁盘 state.json 的格式版本，与 V2/V3 架构代号无关
  nodes: Record<string, NodeRecord>
  edges: NodeEdge[]
  goals: GoalRecord[]
  // 其余：会话、草稿、收藏、视频资源、静态资源、日程等界面/业务账本
}

interface NodeRecord<K extends NodeKind = NodeKind> {
  id: string        // 纯 UUID，跨目标唯一；改名不变
  goalId: string
  kind: K
  title: string
  createdAt: number
  updatedAt: number
  legacyKey?: string // 仅迁移期留痕，新节点不写
  data: NodeDataMap[K]
}

interface NodeEdge {
  from: string   // 上层：宿主 / 大纲 / 上游
  to: string     // 下层
  slot?: string  // 下游认领了上游的哪条目标项
  createdAt: number
}
```

- 节点身份是 `id`，不是名字。标题可随便改，不会断开边、不会重命名磁盘文件。
- 节点之间的所有关系（归属、挂载、大纲槽位）都进 `NodeEdge`，没有第二个关系容器。
- 类型专属字段在 `NodeDataMap` 里收口；`NodeRecord` 只保留共性字段。
- `GoalRecord.rootNodeId` 是**旧数据只读兼容字段**：目标 = 工作区，不再有首页/根文档。新目标固定 `null`，新建首个 doc 也不会抢根；业务一律按 `goalId`（结构页签、组锚、进度、路径、目录都如此）。

## 2. 模块分层与单向依赖

依赖只能向下，不能回指：

```
src/learn/v4/*            纯图核：类型、算子、选择器、持久化、host 契约
        ↓
src/learn/store/*         LearnStore 组装、读盘归一化、状态文件
        ↓
src/agent/sandbox/api/node.ts   Agent 的 api.node.* 适配层
        ↓
src/components/*          画布 / 大纲 / 工作区等 UI
```

硬规则：

- `src/learn/v4/` 不得 import `src/agent/*` 或 `src/components/*`（颜色、会话类型这类领域值必须自带或本地推导）。
- `src/components/`、`src/agent/`、`src/learn/` 不得 import `src/lib/migration/_legacy/`；旧格式只在迁移入口内部使用。
- UI 写入一律走 `v4/storeOps` 或 `v4/ops`，不得直接改 `LearnStore.nodes/edges`。
- `KnowledgeNode` 是 `src/learn/v4/viewTypes.ts` 的只读视图 DTO，不是持久化模型；持久化模型只有 `NodeRecord`。

读侧入口：

- `selectors.ts`：拓扑查询把 `LearnStore` 直接当 `V4GraphCore`（`goals + nodes + edges`）用，零投影。
- `getV4Graph(store)`：只有画布需要坐标 / 草稿 / 收藏时才摊平成完整 `V4GraphSlice`。
- `view.ts` / `viewSessions.ts`：只读视图投影，写入不在其中。

## 3. 磁盘布局与增量持久化

用户目录下：

```
goals/{goalId}/manifest.json          目标元数据 + 该目标的 edges / positions / knowledge / legacyIdMap
goals/{goalId}/nodes/{nodeId}.json    一个节点一个文件
goals/{goalId}/workspaces/{nodeId}/   节点工作区文件
goals/{goalId}/static/manifest.json   静态资源清单
goals/{goalId}/images/  files/        图片与附件
goals/{goalId}/chat.json  mind.json  method.json  workflow.json  tmp.json   附属账本
state.json                            全局界面状态与不属于目标的账本
```

增量算法（`v4/persist.ts`）：

1. `diffPersistOps(prev, next)` 按**引用**判脏：`prev.nodes[id] !== next.nodes[id]` 才算这个节点变了。
2. 变了的节点写一条 `goals/{goalId}/nodes/{id}.json`；被删节点删对应文件；被删目标删整个 goal 目录。
3. 目标级内容（goal 元数据、edges、positions、knowledge、legacyIdMap）任一引用变化，重写该目标的 `manifest.json`。
4. `v4/disk.ts` 把计划翻成 storage 的 write/remove 操作，防抖后一次提交；同步退出走同一份计划。
5. 读盘 `hydrateV4Goals` 以 manifest 为边/坐标权威，节点文件只装节点自己；单个坏节点文件跳过，不拖垮整门课。

因此「改一个节点的标题」= 1 个节点文件写，不产生 removes，也不重写其他节点。

## 4. 如何新增一种节点类型

运行期只改 3 个源文件，加 1 处测试期望：

1. `src/learn/v4/model.ts`
   - 在 `NodeKind` 联合里加字面量。
   - 在 `NodeDataMap` 里加该类型的 `data` 形状（`types.ts` 只是转发，无需改）。
2. 新建 `src/learn/v4/kinds/<kind>.ts`
   - 导出 `NodeKindSpec<'<kind>'>`：`kind / label / maxParents / allowedChildren / createData`。
   - 按需实现 `validateUpdate`、`onAfterUpdate`、`getSlots`、`agentDoc`、`canvas`（宽高与卡片呈现）。
3. `src/learn/v4/registry.ts`
   - import 新 spec，登记进 `NODE_KIND_REGISTRY` 与 `ALL_NODE_KINDS`。
4. `tests/v4/registry.test.ts`
   - 更新 `ALL_NODE_KINDS` 数量断言，并在 `valid` 里加一条最小可建数据；跑一遍注册表契约测试。

以下位置**不需要**为新类型改代码，已做兜底：

- Agent `api.node.*` 的列表、帮助、创建/更新校验全部从注册表读。
- 读盘归一化从 `ALL_NODE_KINDS` 判合法类型。
- 画布色板、缩略图填充色、默认标题都是 `Partial<Record<NodeKind, …>>` + 兜底；想要专属视觉再往对应表加一行即可，不加也能编译运行。

## 5. 相关入口速查

| 关注点 | 文件 |
| --- | --- |
| 模型与 kind 契约 | `src/learn/v4/model.ts`、`types.ts`、`registry.ts`、`kinds/*` |
| 纯图算子（建/删/连/断/改） | `src/learn/v4/ops.ts`、`graph.ts` |
| 写入门面 | `src/learn/v4/storeOps.ts`、`storeGraph.ts` |
| 读取门面 | `src/learn/v4/selectors.ts` |
| 节点宿主契约与实现 | `src/learn/v4/nodeHost.ts` |
| 增量落盘 | `src/learn/v4/persist.ts`、`disk.ts`、`paths.ts`、`sidecars.ts` |
| 只读视图 DTO | `src/learn/v4/viewTypes.ts`、`view.ts`、`viewSessions.ts` |
| `.unr` 旧导出 DTO | `src/learn/export/unrTypes.ts`、`unrPackage.ts` |
| Agent 适配 | `src/agent/sandbox/api/node.ts`、`apiNodeDoc.ts` |
