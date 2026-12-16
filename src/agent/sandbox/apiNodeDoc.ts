/**
 * The **signature and usage** for the `api.node` group — assembled live from
 * `learn/v4/registry`.
 *
 * Why a separate file: the registry no longer hand-writes 200-plus characters of business
 * rules (that is exactly where code and docs drift). Adding a node type means adding one
 * entry in the registry; the 9 api descriptions and the type list here follow along.
 * apiRegistry only places this group in the display order.
 */

import { ALL_NODE_KINDS, NODE_KIND_REGISTRY } from '../../learn/v4/registry'
import type { NodeKind } from '../../learn/v4/types'

export interface NodeApiSeed {
  name: string
  signature: string
  summary: string
  usage: string
  example: string
  trap?: string
  params?: string
  returns?: string
}

function kindLine(kind: NodeKind): string {
  const spec = NODE_KIND_REGISTRY[kind]
  return `  - ${kind}（${spec.label}）：create 给 ${spec.agentDoc.createFields}；update 能改 ${spec.agentDoc.updateFields}`
}

/** 9-line type list: list them all at once, so the model need not trial-and-error each one */
export function nodeKindTable(): string {
  return ALL_NODE_KINDS.map(kindLine).join('\n')
}

export function nodeApiGroupSpec(): { intro: string; usage: string; example: string; apis: NodeApiSeed[] } {
  const table = nodeKindTable()
  return {
    intro: '扁平节点通道：list 查全图 / search 按正则搜标题、正文与 tags → get(id) 看一个节点（含 data 与上下游）→ create / update / edit / delete / link / unlink / groupAdd / groupRemove，help(kind) 现查字段。',
    usage: `节点是学习数据的全部骨架：文档 / 试卷 / 超级文档 / 视频 / 目录 / 文件 / 网页 / 课堂 / 归纳。
**9 种类型同构**：一个 id、一个 title、可选一个 tags 数组、一份 data，关系全部是边（没有嵌套数组、没有对象门面）。

${table}

规矩：
- **tags 是通用字段**：所有类型都可带一个字符串数组（如 ['数学', '待复习']）；create / update({ tags }) 写入，update({ tags: [] }) 清除；node.search 会同时搜标题、正文和 tags。
- **章节直接挂父文档**：章节文档用 \`doc.parentId = 父文档id\` 直接挂成子文档；所有层级都用 doc 子文档表达。
- **同级顺序不是边**：创建顺序与画布排列就是学习顺序；禁止 \`node.link\` 把同级章节首尾串联（第0章 → 第1章），只有跨分支的显式前置依赖才连边。
- **归纳节点是父级的兄弟，不是父级**：某个父节点的直接子节点超过 5 个时，先在**该父节点底下**建一个 group（parentId=父节点 id，data.memberIds 先留空），再用 \`node.groupAdd(groupId, 兄弟节点id)\` 把同父的其他子节点逐个收进去。被收纳节点与 group 是**同级兄弟**，收纳本身不改它们的父子关系与连线；但 \`node.link(父节点id, groupId)\` 会把 group 的所有成员一起改挂到该父级（每个节点仍只有一个上游）。严禁把被收纳节点改挂到 group 下，也禁止归纳嵌套归纳。
- **先 list / search 再动手**：id 全部来自 api.node.list() / api.node.search()（uuid，纯 id，没有 \`o:\` / \`entry:\` 前缀的手工拼法）；
- **update 是字段级 patch**：只给要改的字段（title / tags / data 里的键），不是整份替换；
- **get 的 data 是整形后的视图**：file 不暴露黑白名单，video 带绑定摘要——按需读，不要凭记忆默写；
- **万能互联**：任何类型都能互连，没有类型白名单；每个节点最多 1 个上游，下游数量不限，只防自连、跨目标与成环；归纳节点只作为下游被挂载，不能从归纳节点再连出边。
- 目标 = 工作区，不再有“根文档/首页”概念：新建 doc 不会再自动成为目标入口；\`isRoot\` 仅旧数据兼容字段，新目标恒为 false，不要围着它做设计。`,
    example: `const list = await api.node.list({ kind: 'doc' })
const doc = list.nodes[0]
const view = await api.node.get(doc.id)
await api.node.update(doc.id, { data: { teaching: view.data.teaching + '\\n\\n## 补充' } })`,
    apis: [
      {
        name: 'list',
        signature: 'node.list({ kind?, goalId?, detached? }?)',
        summary: '查全图（默认当前目标）',
        usage: '回 { ok, goalId, goalTitle, rootNodeId, rootPolicy, count, nodes }；每项 { id, kind, title, tags?, goalId, isRoot, isGoalRoot, detached, parentIds, childIds, teachingLength?, hasTeaching? }。doc 的 teachingLength / hasTeaching 是正文摘要，不用再逐个 get 判空。kind 只列一种类型；detached:true 只看游离节点，false 只看有上级的。`rootNodeId` 为 null 是新目标正常状态；`isRoot` 仅旧数据兼容，新目标没有入口文档。',
        example: `const docs = await api.node.list({ kind: 'doc' })`,
        params: 'kind?: 9 种之一；goalId?: 默认当前目标；detached?: boolean',
        returns: '{ ok, goalId, goalTitle, rootNodeId, rootPolicy, count, nodes: NodeLite[] }',
        trap: '没有 entry 伪节点，也没有“默认根文档”：rootNodeId=null 不是错误，parentIds:[] 只是目标顶层节点，不代表已挂根。要看目标全貌就 api.node.list() 一次拿全。显式传错 goalId 会回 ok:false，不会给空数组。',
      },
      {
        name: 'search',
        signature: 'node.search(pattern | { pattern, flags?, kind?, goalId?, detached? })',
        summary: '按正则搜索节点标题、正文与 tags',
        usage: 'pattern 是正则表达式字符串（也接受 /…/ 字面量）；默认 flags=i，g / y 会自动忽略，避免结果飘。搜索范围是当前目标全部节点的 title、可读正文与 tags，回 { goalId, count, nodes }；每项在 NodeLite 基础上多 matchedFields（title / content / tags）和 content 命中时的 snippet。kind / detached / goalId 可缩小范围；要整份内容再用 node.get(uuid)。',
        example: `const hits = await api.node.search('极限|导数', { kind: 'doc' })\nconst tagged = await api.node.search('待复习', { flags: 'i' })`,
        params: 'pattern: 正则字符串；flags?: 默认 i；kind?: 9 种之一；goalId?: 默认当前目标；detached?: boolean',
        returns: '{ ok, goalId, pattern, flags, count, nodes: Array<NodeLite & { matchedFields: string[], snippet?: string }> }',
        trap: 'pattern 不是 glob：`*` 要写成 `.*`，特殊字符要转义；空 pattern 会报错，想全量请用 node.list。',
      },
      {
        name: 'get',
        signature: 'node.get(id)',
        summary: '一个节点的完整视图（含 data 与上下游）',
        usage:
          '回扁平对象（没有 node 包一层）：{ ok, id, kind, goalId, title, tags?, isRoot, detached, data, parents, children, path, updatedAt }。' +
          'parents / children 是 [{ id, kind, title }]；path 是从最上层祖先到本节点的标题数组，可直接写交付账。' +
          'doc 的正文在 **res.data.teaching**，不是 res.node.data.teaching。data 是**整形后的视图**（见 help）。',
        example: `const n = await api.node.get(id)\nconst teaching = n.data.teaching // ✅ doc 正文在这里\n// ❌ n.node.data.teaching 会得到 undefined`,
        returns: '{ ok, id, kind, goalId, title, tags?, isRoot, detached, data, parents, children, path, updatedAt }',
        trap: '没有 n.content，也没有 n.node：正文在 res.data.teaching；写用 api.node.update(uuid, { data }) 或 api.node.edit 做局部替换。',
      },
      {
        name: 'create',
        signature: 'node.create({ kind, title, tags?, data?, parentId?, goalId? })',
        summary: '建节点（可同时挂到某个上级下）',
        usage: 'kind 必填、title 必填（同名不自动复用）。tags 是所有类型通用的可选字符串数组。给了 parentId 就在同一个事务里建边，合法性由引擎判（每个节点只能有一个上游 / 防环）。goalId 省略 = 当前目标。回 { ok, id, node, diagnostics?, warnings? }——doc 的正文格式提醒同时放在 diagnostics 与 warnings。',
        example: `const doc = await api.node.create({ kind: 'doc', title: '极限', tags: ['数学'] })\nconst chapter = await api.node.create({ kind: 'doc', title: '函数', parentId: doc.id })`,
        returns: '{ ok, id, node: { id, kind, title, goalId, tags? }, diagnostics?, warnings? }',
        trap: '章节直接 parentId=父文档；同级章节不要首尾 node.link。归纳节点要用 parentId=被归纳节点的父级；它不是成员的父级。',
      },
      {
        name: 'update',
        signature: 'node.update(id, { title?, tags?, data? })',
        summary: '改标题、标签或业务字段（字段级 patch）',
        usage: '只改给出的键：title、tags 与 data 里的字段名。tags 传空数组即清除。校验在类型自己的 validateUpdate 里（doc 走 LaTeX 守卫 + quote 格式 + 资源存在性 + 组件围栏/公式定界符体检，exam 的 attempts 永不覆写，video confirmed 后 input 冻结）。回 { ok, node, diagnostics?, warnings? }——diagnostics / warnings 是「写得成但不建议」的提醒，不是失败。',
        example: `await api.node.update(docId, { tags: ['待复习'] })\nawait api.node.update(docId, { data: { description: '极限的直观定义' } })`,
        returns: '{ ok, node, diagnostics?, warnings? }',
        params: 'title?: string；tags?: string[]（空数组清除）；data?: 该类型 updateFields 里的键',
        trap: '不是整份替换：没给的字段保持原样；exam 更新卷面不会碰 attempts。只改正文的一个片段用 node.edit，别整篇回写。',
      },
      {
        name: 'edit',
        signature:
          'node.edit(id, { replace: { find, with, all? } | edits: [{ find, with, all? }] | range: { start, end, text } | append: string | prepend: string })',
        summary: '文档正文局部编辑（不整篇回写）',
        usage:
          '只对 doc 生效，改完仍走 validateUpdate 的校验与体检。四种写法选一种：' +
          'replace: { find, with, all? } 精确替换一段；edits: [{ find, with, all? }] 顺序替换多段（最多 20）；' +
          'range: { start, end, text } 按字符区间替换（end 不含）；append / prepend: 字符串。' +
          'find 命中多处且没给 all:true 时直接失败，避免误改。回 { ok, id, replaced, teachingLength, diagnostics?, warnings? }。',
        example: `await api.node.edit(docId, { replace: { find: '旧的结论', with: '新的结论' } })\nawait api.node.edit(docId, { edits: [{ find: 'A', with: 'B' }, { find: 'C', with: 'D' }] })\nawait api.node.edit(docId, { append: '\\n\\n## 补充' })`,
        returns: '{ ok, id, replaced, teachingLength, diagnostics?, warnings? }',
        trap: 'find 是纯字符串精确匹配，不是正则；命中多处要显式 all:true。其他节点类型仍用 node.update。',
      },
      {
        name: 'delete',
        signature: 'node.delete(id)',
        summary: '删节点（不连坐子节点）',
        usage: '删掉这个节点与它身上所有边；子节点**不删**，只是变成游离（detached:true）。同一个事务里级联清理坐标 / 临时变量 / 草稿 / 收藏，释义中来自它的词条只置空来源、保留词条。目标不再有根，删任何文档都不会自动扶正别的节点。回 { ok, deletedId, detachedChildIds }。',
        example: `const r = await api.node.delete(docId)\n// r.detachedChildIds 里是断线后需要重新挂的子节点`,
        returns: '{ ok, deletedId, detachedChildIds }',
        trap: '删文档不删下游：它们只是断线成游离，要一并删就再逐个调',
      },
      {
        name: 'link',
        signature: 'node.link(fromId, toId)',
        summary: '连一条边（上游 → 下游）',
        usage: '全部约束在引擎里判：两端存在、同目标、不连自己、下游没有上级（每个节点最多 1 个上游）、不成环；类型之间没有白名单，任何两类都能连。失败回 { ok:false, error } 并说明是哪一条不满足。建章节优先直接用 api.node.create({ parentId: 父文档id }); 不要用 link 造同级顺序链。',
        example: `await api.node.link(docId, chapterId)`,
        trap: '任何节点已经有上级时再连都会被拒（每个节点只能有一个上游）；下游数量不限。同级章节首尾相连不是树，顺序由创建顺序表达',
      },
      {
        name: 'unlink',
        signature: 'node.unlink(fromId, toId)',
        summary: '断开一条边',
        usage: '只摘这一条边，不动两端节点。下游若因此没有上级就变成游离（detached:true），可重新挂到别的上游。',
        example: `await api.node.unlink(docId, chapterId)`,
        trap: '断线 ≠ 删除：节点和正文都还在，只是没有归属了',
      },
      {
        name: 'groupAdd',
        signature: 'node.groupAdd(groupId, memberId)',
        summary: '把一个同父兄弟节点收进归纳卡',
        usage: '只加引用：group 必须已存在；memberId 与 group 必须同父，或一方还没有父级（引擎会补齐到同一个父级）。成员的父子关系、原有连线都不动；已在别的归纳卡里的节点会被拒绝。回 { ok, groupId, memberId }。',
        example: `const group = await api.node.create({ kind: 'group', title: '基础概念', tags: ['归纳'], parentId: parentId })\nawait api.node.groupAdd(group.id, siblingA)\nawait api.node.groupAdd(group.id, siblingB)`,
        trap: '归纳节点不是成员的父级：不要把成员 parentId 改成 group，也不要 node.link(group, member)。目标根节点、另一个归纳节点都不能收；成员必须同父。注意 node.link(父节点, group) 是另一种操作：它会把 group 的所有成员一起挂到该父级。',
      },
      {
        name: 'groupRemove',
        signature: 'node.groupRemove(groupId, memberId)',
        summary: '把一个节点从归纳卡里移出',
        usage: '只删引用，不删除节点、不改父子关系与连线；不在卡里时幂等返回 ok。',
        example: `await api.node.groupRemove(group.id, siblingA)`,
        trap: '移出归纳卡后成员仍是原父级的子节点，不会变成游离。',
      },
      {
        name: 'help',
        signature: 'node.help(kind?)',
        summary: '现查类型的字段与拓扑规则',
        usage: '不给 kind 回 9 种类型的一句话总览；给了就回该类型的 label / summary / createFields / updateFields 与通用拓扑规则，并附通用 tags 字段说明。动手前先看它，别凭记忆默写字段。',
        example: `const h = await api.node.help('exam')`,
        trap: 'help 是实时从注册表生成的——字段清单以它为准，不以历史对话为准',
      },
    ],
  }
}
