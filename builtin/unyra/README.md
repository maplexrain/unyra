# `@unyra` 内置虚拟目录（只读）

构建期由 `scripts/build-builtin-vfs.mjs` 把本目录打包进 `src/generated/builtinFiles.ts`，运行时通过 `api.files.read / list / stat` 读取，任何写操作都会被拒绝。

## 目录结构

- `skills/<skill>/SKILL.md`：**全局 skill**，对所有 Agent 可用，虚拟路径 `@unyra/skills/<skill>/`。
- `agents/<agent-id>/skills/<skill>/SKILL.md`：**某个 Agent 自己的 skill**，仅该 Agent 可用，虚拟路径 `@unyra/agents/<agent-id>/skills/<skill>/`。

Agent 的归属由目录位置决定，不再在 frontmatter 写 `agents`。

## SKILL.md 规范

frontmatter 只保留极简元数据（会注入提示词，务必少）：

```yaml
---
name: 技能名称
description: 一句话说明何时使用
aliases: 别名1, 别名2
---
```

正文放完整的操作规程、参数说明、示例与 references；正文不进入提示词，Agent 需要时按需 `api.files.read`。
由宿主读取的调度信息（若需要）放在正文末尾的 `## Dispatch contract` 代码块里，而不是 frontmatter。