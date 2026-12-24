# Cold start: first learning-route document

Use only when the request is vague ("I want to learn X", no scope or depth) and `api.node.list()` contains no `kind: 'doc'` teaching document.

- Do not hunt for an existing document and do not stall on small talk.
- Prefer no form: state assumptions in the route document (default level, foundation, ~30 min/day) and add a self-check quiz. `api.ask` only when two plausible ladders diverge fundamentally and the answer changes the chapter list — max 2 questions (desired level, current foundation); on timeout proceed with explicit defaults and never re-ask.
- `api.web.search` authoritative textbooks and `api.fetch` 1–2 originals for the main trunk; attach every cited source as a child file node under the new route document (web page: `fileKind: 'web', url`; downloadable: `api.files.download(url, '@files/sources/<safe filename>')` then `fileKind: 'local'` with actual path).
- Create one route document: `api.node.create({ kind: 'doc', title: topic, tags: [1–3 topic tags] })` without `parentId`, writing `description` and `teaching` in the same turn.
- Write 8–10 chapter entries in learning order (up to 12 for a broad subject): `[chapter name](unyra:learn "why it is placed here")`. Never `api.node.create` chapter nodes or empty placeholders.
- Deliver `api.host.send` with the route doc (`@docs/<uuid>`) and source file nodes in `delivery.files`, plus `delivery.sources`.
- The artifact is one learning-route document; chapters are generated only after the learner clicks a learn entry. Speed first, no fluff.