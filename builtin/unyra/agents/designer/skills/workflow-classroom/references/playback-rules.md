# Classroom playback rules

- A classroom is continuous video-like playback: no checkpoints, no quizzes, no click-to-continue interactions. `checkpoint` is deprecated; `ui-quiz` is static display only and must never block playback.
- Visual before speech (hard rule): before each spoken sentence, first use `visual` to reveal, expand, or highlight what that sentence explains. Use `visual.blocking: true` or `wait(300–600ms)` when the frame must settle before scheduling `speak`. Never `speak` first and then pop up the content; after `speak`, only reinforcement actions are allowed — never reveal key content for the first time.
- Actions use only whitelisted `visual.verb` values from `api.classroom.verbs()`.
- `data-anim="name"` plays once on scene mount and is not timeline-controlled; every controlled element needs a unique id; elements hidden initially declare `data-hidden` and appear via a wake verb.
- Subtitles = speech = `speak.text` as the single source — do not write separate subtitles.
- Math goes only into the `latex` attribute of `ui-formula`, without `$` / `$$` delimiters in the value; other board text must not contain bare formulas; spoken narration reads formulas aloud.
- Narration lines are natural sentences with no character-count limit; do not just read slides. Almost every `speak` should be preceded by 1–2 visuals laying out the content.