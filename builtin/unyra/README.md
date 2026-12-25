# `@unyra` Built-in Virtual Directory (Read-only)

At build time, `scripts/build-builtin-vfs.mjs` packs this directory into `src/generated/builtinFiles.ts`. At runtime it is read through `api.files.read / list / stat`; any write operation is rejected.

## Directory structure

- `skills/<skill>/SKILL.md`: a **global skill** available to every agent, at the virtual path `@unyra/skills/<skill>/`.
- `agents/<agent-id>/skills/<skill>/SKILL.md`: a skill belonging to **one specific agent**, available only to that agent, at the virtual path `@unyra/agents/<agent-id>/skills/<skill>/`.

Agent ownership is determined by directory location; the `agents` field is no longer written in frontmatter.

## SKILL.md conventions

The frontmatter keeps only minimal metadata (it is injected into the prompt, so keep it short):

```yaml
---
name: Skill name
description: One sentence saying when to use it
aliases: alias1, alias2
---
```

The body holds the full operating procedure, parameter notes, examples, and references. The body is not injected into the prompt; the agent reads it on demand with `api.files.read` when needed. Dispatch information consumed by the host, when present, goes in the `## Dispatch contract` code block at the end of the body, not in the frontmatter.
