# 单词本（unyra 插件开发完整案例）

网页里划一个词 → 进本子 → 那一处正文被标出来 → 鼠标停上去看中文释义、点朗读 →
鼠标经过左侧工具条的书本图标，就贴着按钮弹出词本 tip，按「未学习 / 已学习」翻。

只用了 v4 的公开能力，没有任何为「单词本」定制的接口：

| 用到的东西 | 用途 |
| --- | --- |
| `unyra.ui.surface.selectionAction` | 划词菜单里加「加入单词本」（`shortOnly`，整段话不弹） |
| `unyra.page.selection()` / 事件 `page:selection` | 知道划了什么词、在第几次出现、哪一页；同时用它预取释义 |
| `unyra.page.marks.add / update / remove / onAction` | 在正文里包一层自己的高亮 + 悬停卡片（朗读 / 已学按钮） |
| `unyra.ui.surface.toolButton` | 网页左侧 40px 工具条上的入口 |
| `unyra.ui.surface.panel({ trigger: 'hover' })` | 贴着工具条按钮的悬停 tip（不再占页签右上角） |
| `window.speechSynthesis` | 朗读走系统/内核自带音色，不产生云端 TTS 费用 |
| `unyra.storage.kv` | 词表持久化（`words`） |
| `unyra.http.request` | 有道免费词条接口查中文释义与音标；查不到留空，面板里手改 |

## 文件

- `main.tsx`：入口。注册悬停面板 → 工具条按钮 → 划词菜单项 → 标记按钮回调 → 选区预取 → 命令。
- `src/actions.ts`：所有动作（加入 / 朗读 / 已学 / 删除 / 改释义 / 手动加词）与卡片口径。
- `src/store.ts`：词表 + `useSyncExternalStore` 订阅，kv 持久化。
- `src/dict.ts`：中文释义查询 + 单词级缓存（划词即预取，失败静默）。
- `src/WordbookPanel.tsx`：悬停 tip 面板（两栏 + 手动加词）。
- `unyra.d.ts`：本插件用到的 API 子集（宿主会为新插件生成完整版）。

## 权限

`manifest.json` 声明 `page`（选区 / 标记 / 插槽）、`network`（查词典）。
朗读走浏览器/系统自带能力，不需要 `speech` 权限。少声明会在这几个调用处直接抛错，
插件本身仍能加载。

## 说明

- 页内高亮不改 DOM：宿主把锚点词对应的文本 Range 写入 CSS Custom Highlight API
  （`CSS.highlights` + `::highlight`），跟着文字走，滚动不会错位，也不会影响页面排版；
  换页 / 重载后由宿主按页签重画。
- 插件与内置标注各占一层 highlight，互不擦除；同一处也可以叠加标注。
- 词条找不到锚点（词被页面改了 / 换了页）时不画高亮，词仍在单词本里，tip 里可朗读 / 删除。
- 释义在划词时就发请求（`events.on('page:selection')` → `prefetch`），点「加入单词本」通常
  不用等；同一次会话内同词只查一次。
