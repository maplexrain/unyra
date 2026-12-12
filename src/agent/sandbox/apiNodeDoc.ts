/**
 * `api.node` 这一组的**签名与用法**——从 `learn/v4/registry` 实时拼装。
 *
 * 为什么单独一个文件：注册表里不再手写 200 多字的业务规则（那正是代码与文档漂移的来源）。
 * 加一种节点类型 = 在 registry 里加一条，这里的 11 条 api 说明、类型清单、允许的子类型、
 * 上级上限全部跟着变；apiRegistry 只负责把这一组塞进展示顺序里。
 */

import { ALL_NODE_KINDS, NODE_KIND_REGISTRY, kindLabel } from '../../learn/v4/registry'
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
  const parents = spec.maxParents === Infinity ? '上级不限' : `最多 ${spec.maxParents} 个上级`
  const kids = spec.allowedChildren.length ? spec.allowedChildren.map((k) => kindLabel(k)).join(' / ') : '无（叶子）'
  return `  - ${kind}（${spec.label}）：${parents}；可挂 ${kids}。create 给 ${spec.agentDoc.createFields}；update 能改 ${spec.agentDoc.updateFields}`
}

/** 11 行类型清单：一次列全，省掉模型逐个试错 */
export function nodeKindTable(): string {
  return ALL_NODE_KINDS.map(kindLine).join('\n')
}

export function nodeApiGroupSpec(): { intro: string; usage: string; example: string; apis: NodeApiSeed[] } {
  const table = nodeKindTable()
  return {
    intro: '扁平节点通道：list 查全图 / search 按正则搜标题、正文与 tags → get(id) 看一个节点（含 data 与上下游）→ create / update / delete / link / unlink / groupAdd / groupRemove，help(kind) 现查字段。',
    usage: `节点是学习数据的全部骨架：文档 / 大纲 / 笔记 / 试卷 / 超级文档 / 视频 / 项目 / 文件 / 课堂。
**11 种类型同构**：一个 id、一个 title、可选一个 tags 数组、一份 data，关系全部是边（没有嵌套数组、没有对象门面）。

${table}

规矩：
- **tags 是通用字段**：所有类型都可带一个字符串数组（如 ['数学', '待复习']）；create / update({ tags }) 写入，update({ tags: [] }) 清除；node.search 会同时搜标题、正文和 tags。
- **两段边建树铁律**：大纲节点只挂父文档一条边（\`outline.parentId = 父文档id\`）；章节文档必须挂大纲并传槽位（\`doc.parentId = 大纲id, doc.slot = child.key\`）。已列入大纲的章节严禁再挂回父文档，否则大纲 slots 全部悬空。
- **同级顺序不是边**：大纲 \`data.children[]\` 的顺序就是学习顺序；禁止 \`node.link\` 把同级章节首尾串联（第0章 → 第1章），只有跨分支的显式前置依赖才连边。
- **归纳节点是父级的兄弟，不是父级**：某个父节点的直接子节点超过 5 个时，先在**该父节点底下**建一个 group（parentId=父节点 id，data.memberIds 先留空），再用 \`node.groupAdd(groupId, 兄弟节点id)\` 把同父的其他子节点逐个收进去。被收纳节点与 group 是**同级兄弟**，父子关系与连线都不变；严禁把被收纳节点改挂到 group 下，也禁止 outline 进归纳。
- **先 list / search 再动手**：id 全部来自 api.node.list() / api.node.search()（uuid，纯 id，没有 \`o:\` / \`entry:\` 前缀的手工拼法；大纲 id 由 list 给出）；
- **update 是字段级 patch**：只给要改的字段（title / tags / data 里的键），不是整份替换；
- **get 的 data 是整形后的视图**：file 不暴露黑白名单，video 带绑定摘要——按需读，不要凭记忆默写；
- 连接合法性由引擎判：子类型的 allowedChildren、单父类型的 maxParents、大纲槽位的唯一占用、防环；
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
        usage: '回 { goalId, count, nodes }；每项 { id, kind, title, tags?, goalId, isRoot, detached, parentIds, childIds, slots? }。kind 只列一种类型；detached:true 只看游离节点，false 只看有上级的。`isRoot` 仅旧数据兼容，新目标没有入口文档。',
        example: `const docs = await api.node.list({ kind: 'doc' })`,
        params: 'kind?: 11 种之一；goalId?: 默认当前目标；detached?: boolean',
        returns: '{ goalId, count, nodes: NodeLite[] }',
        trap: '没有 entry 伪节点，也没有“默认根文档”：要看目标全貌就 api.node.list() 一次拿全。',
      },
      {
        name: 'search',
        signature: 'node.search(pattern | { pattern, flags?, kind?, goalId?, detached? })',
        summary: '按正则搜索节点标题、正文与 tags',
        usage: 'pattern 是正则表达式字符串（也接受 /…/ 字面量）；默认 flags=i，g / y 会自动忽略，避免结果飘。搜索范围是当前目标全部节点的 title、可读正文与 tags，回 { goalId, count, nodes }；每项在 NodeLite 基础上多 matchedFields（title / content / tags）和 content 命中时的 snippet。kind / detached / goalId 可缩小范围；要整份内容再用 node.get(uuid)。',
        example: `const hits = await api.node.search('极限|导数', { kind: 'doc' })\nconst tagged = await api.node.search('待复习', { flags: 'i' })`,
        params: 'pattern: 正则字符串；flags?: 默认 i；kind?: 11 种之一；goalId?: 默认当前目标；detached?: boolean',
        returns: '{ ok, goalId, pattern, flags, count, nodes: Array<NodeLite & { matchedFields: string[], snippet?: string }> }',
        trap: 'pattern 不是 glob：`*` 要写成 `.*`，特殊字符要转义；空 pattern 会报错，想全量请用 node.list。',
      },
      {
        name: 'get',
        signature: 'node.get(id)',
        summary: '一个节点的完整视图（含 data 与上下游）',
        usage: '回 { ok, id, kind, goalId, title, tags?, isRoot, detached, data, parents, children, slots?, updatedAt }。parents / children 是 [{ id, kind, title, slot? }]；大纲类节点额外给 slots（每条目标项 { key, label, occupied, childId?, childTitle? }，occupied:false = 悬空槽位）。data 是**整形后的视图**（见 help）。',
        example: `const n = await api.node.get(id)\nconsole.log(n.data, n.parents, n.children)`,
        returns: '{ ok, id, kind, goalId, title, tags?, isRoot, detached, data, parents, children, slots?, updatedAt }',
        trap: '没有 n.content：正文在 data 里，写用 api.node.update(uuid, { data })',
      },
      {
        name: 'create',
        signature: 'node.create({ kind, title, tags?, data?, parentId?, slot?, goalId? })',
        summary: '建节点（可同时挂到某个上级下）',
        usage: 'kind 必填、title 必填（同名不自动复用）。tags 是所有类型通用的可选字符串数组。给了 parentId 就在同一个事务里建边，合法性由引擎判（类型 / 单父 / 槽位 / 防环）；给了 slot 表示认领上游大纲的目标项。goalId 省略 = 当前目标。回 { ok, id, node, diagnostics? }：把章节误挂到父文档、而标题命中了该父文档下大纲的空槽位时，diagnostics 会明确给出 parentId: 大纲id + slot: key 的改法。',
        example: `const doc = await api.node.create({ kind: 'doc', title: '极限', tags: ['数学'] })\nconst outline = await api.node.create({ kind: 'outline', title: '大纲', parentId: doc.id })
await api.node.update(outline.id, { data: { children: [{ title: '函数', summary: '…' }] } })
const chapter = await api.node.create({ kind: 'doc', title: '函数', parentId: outline.id, slot: '函数' })`,
        returns: '{ ok, id, node: { id, kind, title, goalId, tags? }, diagnostics? }',
        trap: '章节挂在父文档而不是大纲，会让大纲槽位全部悬空；必须 parentId=大纲, slot=child.key。同级章节不要首尾 node.link。归纳节点要用 parentId=被归纳节点的父级；它不是成员的父级。',
      },
      {
        name: 'update',
        signature: 'node.update(id, { title?, tags?, data? })',
        summary: '改标题、标签或业务字段（字段级 patch）',
        usage: '只改给出的键：title、tags 与 data 里的字段名。tags 传空数组即清除。校验在类型自己的 validateUpdate 里（doc 走 LaTeX 守卫 + quote 格式 + 资源存在性，exam 的 attempts 永不覆写，video confirmed 后 input 冻结）。回 { ok, node, diagnostics? }——diagnostics 是「写得成但不建议」的提醒，不是失败。',
        example: `await api.node.update(docId, { tags: ['待复习'] })\nawait api.node.update(docId, { data: { description: '极限的直观定义' } })`,
        returns: '{ ok, node, diagnostics? }',
        params: 'title?: string；tags?: string[]（空数组清除）；data?: 该类型 updateFields 里的键',
        trap: '不是整份替换：没给的字段保持原样；exam 更新卷面不会碰 attempts',
      },
      {
        name: 'delete',
        signature: 'node.delete(id)',
        summary: '删节点（不连坐子节点）',
        usage: '删掉这个节点与它身上所有边；子节点**不删**，只是变成游离（detached:true）。同一个事务里级联清理坐标 / 临时变量 / 草稿 / 收藏，释义中来自它的词条只置空来源、保留词条。目标不再有根，删任何文档都不会自动扶正别的节点。回 { ok, deletedId, detachedChildIds }。',
        example: `const r = await api.node.delete(noteId)\n// r.detachedChildIds 里是断线后需要重新挂的子节点`,
        returns: '{ ok, deletedId, detachedChildIds }',
        trap: '删文档不删下游：它们只是断线成游离，要一并删就再逐个调',
      },
      {
        name: 'link',
        signature: 'node.link(fromId, toId, slot?)',
        summary: '连一条边（上游 → 下游）',
        usage: '全部约束在引擎里判：两端存在、同目标、不连自己、上游类型允许这种子、下游的上级数没满、slot 属于上游且未被别人认领、不成环。失败回 { ok:false, error } 并说明是哪一条不满足。建章节优先直接用 api.node.create({ parentId: 大纲id, slot }); 不要用 link 造同级顺序链。',
        example: `await api.node.link(outlineId, docChildId, 'children[0].key')`,
        trap: '单父类型（笔记 / 超级文档 / 试卷）已经有上级时再连会被拒；同级章节首尾相连不是树，顺序由 outline.children 表达',
      },
      {
        name: 'unlink',
        signature: 'node.unlink(fromId, toId)',
        summary: '断开一条边',
        usage: '只摘这一条边，不动两端节点。下游若因此没有上级就变成游离（detached:true）；大纲的槽位随即释放，可被别的节点认领。',
        example: `await api.node.unlink(outlineId, docChildId)`,
        trap: '断线 ≠ 删除：节点和正文都还在，只是没有归属了',
      },
      {
        name: 'groupAdd',
        signature: 'node.groupAdd(groupId, memberId)',
        summary: '把一个同父兄弟节点收进归纳卡',
        usage: '只加引用：group 必须已存在；memberId 与 group 必须同父，或一方还没有父级（引擎会补齐到同一个父级）。成员的父子关系、原有连线都不动；已在别的归纳卡里的节点会被拒绝。回 { ok, groupId, memberId }。',
        example: `const group = await api.node.create({ kind: 'group', title: '基础概念', tags: ['归纳'], parentId: parentId })\nawait api.node.groupAdd(group.id, siblingA)\nawait api.node.groupAdd(group.id, siblingB)`,
        trap: '归纳节点不是成员的父级：不要把成员 parentId 改成 group，也不要 node.link(group, member)。大纲、目标根节点、另一个归纳节点都不能收；成员必须同父。',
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
        usage: '不给 kind 回 11 种类型的一句话总览；给了就回该类型的 label / summary / maxParents / allowedChildren / createFields / updateFields，并附通用 tags 字段说明。动手前先看它，别凭记忆默写字段。',
        example: `const h = await api.node.help('exam')`,
        trap: 'help 是实时从注册表生成的——字段清单以它为准，不以历史对话为准',
      },
    ],
  }
}
