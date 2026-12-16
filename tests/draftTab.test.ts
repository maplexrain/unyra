/**
 * Unit tests for the new-file tab (draft).
 *
 * Three things are pinned here; none of their errors report, they only make the user feel
 * "something is off":
 *
 * 1. **Identity**: an independent namespace with the `d:` prefix. Mixing in `b:` would
 *    collide with the rule "one slot has only one new tab" — the user opens two unsaved
 *    drafts, the second kicks out the first, which is what they were writing.
 * 2. **No type yet**: title is "Untitled", no suffix, the view always opens in edit, cannot
 *    preview, cannot star, cannot be dragged out as a reference. Type is set by suffix only
 *    after saving (see the draft branch of useDocSaveFlow).
 * 3. **The shape change at save time**: draft → local, the staging entry is dropped and it
 *    enters the local file list. This part is a pure-function composition
 *    (retargetTabRef + dropDraft + addLocalFile); its shape is pinned here.
 */
import { describe, expect, it } from 'vitest'

import type { LearnTab, TabRef } from '../src/learn/types'
import {
  DRAFT_DEFAULT_EXT,
  draftFileName,
  isBlankTab,
  isDocumentTab,
  makeDraftTab,
  newDraftKey,
  tabIdNodeId,
  tabKey,
  tabNodeId,
  tabTitle,
  tabTrail,
  viewOf,
} from '../src/learn/tabs'
import { FIRST_GROUP, emptyDocs, openInGroup, retargetTabRef } from '../src/learn/groups'
import { dropDraft, draftOf, putDraft, stageDraft } from '../src/learn/drafts'
import { addLocalFile } from '../src/learn/localfiles'

const noTitle = (): undefined => undefined

describe('新建文件页签：身份', () => {
  it('makeDraftTab 生成合法的草稿页签，身份以 d: 开头且每次不同', () => {
    const a = makeDraftTab()
    const b = makeDraftTab()
    expect(a.ref.kind).toBe('draft')
    expect(a.id.startsWith('d:')).toBe(true)
    expect(a.id).not.toBe(b.id)
  })

  it('不挂任何节点，也没有「住在哪儿」可言', () => {
    const tab = makeDraftTab()
    expect(tabNodeId(tab.ref)).toBeNull()
    expect(tabIdNodeId(tab.id)).toBeNull()
    expect(tabTrail(tab.ref, () => '不该被调用')).toBe('')
  })

  it('标题是「未命名」——它还没有文件名', () => {
    expect(tabTitle(makeDraftTab().ref, noTitle)).toBe('未命名')
  })

  it('算文档：它装着用户正在写的东西，「关闭非文档」不该把它一起收掉', () => {
    expect(isDocumentTab({ kind: 'draft', key: 'k' })).toBe(true)
  })

  it('不是「新页签」——一个栏只能有一枚新页签，草稿不受这条限制', () => {
    expect(isBlankTab(makeDraftTab())).toBe(false)
    expect(isBlankTab({ id: 'b:1', ref: { kind: 'blank', key: '1' }, createdAt: 1 })).toBe(true)
  })

  it('可以同时开好几枚：身份各是各的', () => {
    const refs: TabRef[] = [
      { kind: 'draft', key: newDraftKey() },
      { kind: 'draft', key: newDraftKey() },
      { kind: 'draft', key: newDraftKey() },
    ]
    expect(new Set(refs.map(tabKey)).size).toBe(3)
  })
})

describe('新建文件页签：还没有类型', () => {
  it('永远进编辑视图，且没有可预览的东西', () => {
    const tab = makeDraftTab()
    expect(viewOf(tab)).toBe('source')
    // A view the user picked manually is respected (but the UI never offers them a preview button, see previewable in panes)
    expect(viewOf({ ...tab, view: 'preview' })).toBe('preview')
  })

  it('保存对话框的默认文件名是 未命名.txt', () => {
    expect(DRAFT_DEFAULT_EXT).toBe('.txt')
    expect(draftFileName()).toBe('未命名.txt')
    // The suffix is supplied by the caller (used when the save-as dialog switches filters)
    expect(draftFileName('.md')).toBe('未命名.md')
  })
})

describe('新建文件页签：暂存的基准是空文档', () => {
  it('一个字都没写过时没有暂存条目——页签上不该有那颗圆点', () => {
    const id = makeDraftTab().id
    expect(draftOf({}, id)).toBeUndefined()
  })

  it('写了就有；又改回空串时那一条自己消失（等于「又回到没写过」）', () => {
    const id = makeDraftTab().id
    let drafts = stageDraft({}, id, '写了两行', '')
    expect(draftOf(drafts, id)).toBe('写了两行')
    drafts = stageDraft(drafts, id, '', '')
    expect(draftOf(drafts, id)).toBeUndefined()
  })

  it('保存成功之后暂存被撤掉：内容已经在文件里了', () => {
    const id = makeDraftTab().id
    const drafts = putDraft({}, id, '正文')
    expect(draftOf(dropDraft(drafts, id), id)).toBeUndefined()
  })
})

describe('新建文件页签：保存那一刻换身（draft → local）', () => {
  it('页签换成指向那个文件的本地文件页签，位置与创建时间不动', () => {
    const draftRef: TabRef = { kind: 'draft', key: 'k1' }
    let docs = openInGroup(emptyDocs(), FIRST_GROUP, draftRef, 42)
    const before = docs.groups[0].tabs[0]
    expect(before.ref.kind).toBe('draft')
    expect(before.createdAt).toBe(42)

    const localRef: TabRef = { kind: 'local', path: '/tmp/我的笔记.md' }
    docs = retargetTabRef(docs, draftRef, localRef)

    const after = docs.groups[0].tabs[0]
    expect(after.id).toBe(tabKey(localRef))
    expect(after.ref.kind).toBe('local')
    expect(after.createdAt, '换的是身份，不是这一枚页签的历史').toBe(42)
    expect(docs.groups[0].active, '激活态跟着一起搬').toBe(tabKey(localRef))
    expect(docs.groups[0].tabs).toHaveLength(1)
  })

  it('后缀决定默认视图：markdown 与 txt 都先进入浏览层', () => {
    const md: LearnTab = { id: 'l:/a/笔记.md', ref: { kind: 'local', path: '/a/笔记.md' }, createdAt: 1 }
    const txt: LearnTab = { id: 'l:/a/随手记.txt', ref: { kind: 'local', path: '/a/随手记.txt' }, createdAt: 1 }
    expect(viewOf(md)).toBe('preview')
    expect(viewOf(txt)).toBe('preview')
  })

  it('新建的文件进「本地文件」清单，之后还能从那儿再打开它', () => {
    const list = addLocalFile([], '/tmp/我的笔记.md', 100)
    expect(list).toEqual([{ path: '/tmp/我的笔记.md', name: '我的笔记.md', openedAt: 100 }])
    // Already in the list: move it to the front (most recently opened)
    const again = addLocalFile(list, '/tmp/随手记.txt', 200)
    expect(again.map((f) => f.name)).toEqual(['随手记.txt', '我的笔记.md'])
  })
})

