# Prompt Load Review

Use this reference when building `feedback.prompt` and report section 6.3. It answers one question: can a prompt surface be lighter without changing behavior?

## Surfaces

Inventory only what the run actually saw:
- role system prompt and work system prompt, by layer; write "not visible" when the full text is hidden
- skill frontmatter, `SKILL.md` body, and `references/`
- tool descriptions, signatures, and `api.help` examples
- dispatch, handoff, and alignment templates plus runtime reminders
- generation specs or validators when they act as instructions

Conversation messages and receipts are evidence for what happened, not prompt surfaces. Never infer unseen prompt text or quote it from memory.

## Measure the load

For each surface record `fixed` (injected every turn), `per-read` (read once when the skill is used), or `on-demand` (read only for a specific need). Count characters from the text actually available; give tokens only with a stated method, otherwise `unknown` plus basis. Count both the removed text and any added pointer or glue: a cut is real only when net saving is positive.

## Candidate test

A candidate needs at least one of:
1. Duplicate: the same rule or fact appears in two or more surfaces; name the authoritative owner and whether every reader path is guaranteed to see it.
2. No decision: the passage changed no decision or action in this run; cite where it was read and what happened next.
3. Bad shape: the rule is necessary, but repeated examples or long-tail detail can be compressed or moved on-demand while the trigger stays in the injected layer.

If none applies, mark `keep` and say why. Do not manufacture a cut just to fill the table.

## Classify

- keep: safety, privacy, permission, validation, read-back, contract IDs, units, or next step; also when evidence is insufficient.
- delete: no observed decision, contract, or discovery value.
- merge: duplicate; choose one owner and make other surfaces point to it.
- compress: shorten examples or phrasing without losing the discriminator that changes behavior.
- move-on-demand: move long-tail detail to a skill body or reference, keeping a one-line discovery trigger in the always-injected surface.

Intentional repetition is not waste when each surface is read independently and cannot rely on another (dispatch, brief, template). Mark it `keep (intentional duplication)` unless a single owner is guaranteed present on every path.

## Row and verdict

Report row: layer/location | rule or example (minimal quote) | purpose / decision changed | duplicate of | load (kind, chars, est. tokens) | action | net saving | accuracy risk + guard | evidence | verify.

`trim` only when at least one cut has positive net saving and a concrete guard; `keep` when no safe cut was found; `insufficient evidence` when the surface was not visible or the run did not exercise it.

## Guardrails

Never cut correctness, IDs or units, completion and validation, read-back, privacy, permissions, or safety. Do not treat shorter as better. A cut without evidence is a hypothesis, not a finding; label it and keep the original rule.