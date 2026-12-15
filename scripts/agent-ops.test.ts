/**
 * Regression probes for the new architecture: run directly in Node, no browser and no Electron needed.
 *
 * Why keep a separate suite: the changes touched the invisible layer — how a node's two documents are
 * persisted, how old data migrates, how paths resolve, and whether every execute api is actually
 * registered. Getting these wrong doesn't fail loudly in the UI; it only surfaces after the user has
 * written a long note, as if nothing was changed.
 *
 * Covers five areas:
 * 1. Storage: persist/read-back of a node's two documents, plus migration from the old layout
 *    (content field + per-node chat.json);
 * 2. Path addressing: the various path spellings and the candidate lists in errors;
 * 3. execute: a fake sandbox runner exercises the whole buildApi + learn/agentOps path, and checks
 *    that the sandbox-injected api list matches the actually registered apis — a list entry with no
 *    implementation is the kind of failure where the model follows the prompt and gets 'no such api
 *    in the sandbox';
 * 4. Follow / detach (lib/scrollFollow): wheel scaling and the two threshold boundaries;
 * 5. Image input: neutral fragment fields mapped to the three provider protocols, byte-stable history
 *    with images (a prerequisite for prefix caching), image reference round-trip through chat.json,
 *    and whether to allow the request when the model does not accept images.
 *
 * Most of this can't be checked by eye: a mistake doesn't fail loudly — it surfaces as a 400 on the
 * real request, or worse, prefix caching is invalidated wholesale after switching providers and the
 * user silently pays full price again.
 *
 * Run: node scripts/run-agent-ops-test.mjs (see test:agent in package.json)
 *
 * Split history: this file was one 1900+ line monolith, now split by domain into scripts/agent-ops/
 * (harness.ts holds module-level fixtures and the ok() counter; the five *.test.ts hold the case
 * groups). This file is just the entry: it imports each group and runs them in the original order. The
 * assertions that run at module evaluation time (storage / old-layout migration / path addressing)
 * live in harness.ts, triggered by the first import, still before all test functions — order and
 * side-effect timing match the pre-split version.
 */
import { fails, pass } from './agent-ops/harness'
import { apiNameTests, toolTests } from './agent-ops/docs.test'
import { scrollTests } from './agent-ops/reading.test'
import { examTests, methodAndSdocTests, userInfoTests, workflowTests } from './agent-ops/exam.test'
import { budgetAndAttachTests, imageTests, staticTests } from './agent-ops/media.test'
import { cspTests, proxyTests, shortcutTests, themeTokensTests } from './agent-ops/misc.test'

// The list check is called once by the overall flow at the end of the file (it used to be called here too, and both assertion groups would double-count)
toolTests()

/** Report after all groups finish: pass only if everything passes; list each failure (assertion
 * messages carry context for direct locating) */
apiNameTests()
  .then(() => scrollTests())
  .then(() => imageTests())
  .then(() => staticTests())
  .then(() => budgetAndAttachTests())
  .then(() => examTests())
  .then(() => cspTests())
  .then(() => methodAndSdocTests())
  .then(() => workflowTests())
  .then(() => userInfoTests())
  .then(() => themeTokensTests())
  .then(() => proxyTests())
  .then(() => shortcutTests())
  .then(() => {
    console.log('PASS ' + pass)
    if (fails.length) {
      console.log('FAIL ' + fails.length)
      for (const f of fails) console.log('  - ' + f)
      process.exitCode = 1
    } else {
      console.log('ALL OK')
    }
  })
