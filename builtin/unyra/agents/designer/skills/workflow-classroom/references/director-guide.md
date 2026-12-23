# Classroom director guide

## Stage composition

- One focus per scene, whitespace ≥30%, 1–3 main components, cards ≤2–3 short lines — split scenes rather than crowd.
- At most one high-saturation focal point per scene (`tone="seal"` or highlight); supporting cards use `tone="sunken"` or quiet fill. Use `dimOthers` + `resetFocus` for spotlight depth: "there must be dark for light to read; all bright means none bright".
- Avoid repeated layouts: never use the same skeleton for two consecutive scenes. Recommended rhythm: 1) prologue (`ui-banner` / `ui-quote` centered, topic + route) → 2) intuition vs essence (`ui-split ratio="3:2"` or `ui-compare`) → 3) mechanism (`ui-pipeline`, `ui-steps`, or `ui-diagram` + `drawSvg`) → 4) quantitative peak (`ui-formula`, `ui-stat`, `ui-breakdown`) → 5) summary (`ui-banner` / `ui-quote` echoing topic + next step).
- Completeness first: every must-memorize list / formula table / definition list from the source document must enter the classroom item by item — delete nothing; if crowded split scenes, use two columns, shrink fonts, or reveal in stages; never downgrade to narration or callouts.

## Motion choreography

- Match motion to meaning: concepts/summaries `riseIn`; steps/unfolding `unfold`; conclusions/QED `stamp`; formulas/essence `blurIn` or `shimmer`; focus `spotlight` or `ripple`; pitfalls `shake`; metrics `countUp`; code `typewriter`.
- Stagger reveals; never pop multiple elements with repeated `popIn`. Interleave short `speak` or `wait(220–380)`; static cards switching focus with `spotlight` / `dimOthers` beat constant bouncing.
- Zero `data-anim` is legal: timeline actions via `action.verb` carry the rhythm; never put a `data-anim` name into `action.verb`.

## Sound as punctuation

- Restraint: assign `params.sfx` or `scene.sfx` to only 1–3 dramatic turns / insights / conclusions per scene; let other actions advance silently; total lesson sound effects stay restrained (3–8).
- Reference: banner entrance `swell`; scene slide `whoosh`/`swish`; scroll/flip `paper`; step/node `tick`; insight `chime`/`sparkle`; spotlight/shimmer `glass`/`shimmer`/`focus`; pitfall shake `error`; suspense `tension`/`heartbeat`. `countUp` (`count`), `typewriter` (`typing`), `stamp` (`stamp`), `tada` (`success`) carry their own sound — pass `sfx:"none"` to suppress.

## Opening and closing

- First scene introduces the topic, why learn it, and the route; show cover/title/route map before speaking — do not jump straight into knowledge points.
- Last scene summarizes key points in one or two sentences and says a closing line such as "That is all for this classroom, see you next time"; do not stop abruptly.
- Narration is natural sentences with no character-count limit; speak intuition, analogies, and questions ("look here", "did you notice?"), not slide-reading. Almost every `speak` should follow 1–2 visuals laying out its content.