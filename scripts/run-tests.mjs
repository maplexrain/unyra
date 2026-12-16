/**
 * Unified test entry (package.json test runs it): all tests in one pass.
 *
 * Why this extra layer: the things to run are spread across several commands (vitest unit
 * tests plus two Node probes); remembering them by hand misses some, and "which layer did this
 * touch, which tests to run" should not be judged by a person. One `npm run test` before commit.
 *
 * Each suite spawns its own node subprocess with stdio inherited into the current terminal
 * (original errors stay visible), then prints a summary line; any failed suite exits non-zero.
 * This points node straight at the entry file instead of going through npm/npx — on Windows that
 * would cross a .cmd shim and a shell.
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

/** One entry per suite; order fixed, output matches the same-named scripts in package.json. */
const STEPS = [
  { name: 'vitest 单元测试', entry: 'node_modules/vitest/vitest.mjs', args: ['run'] },
  { name: 'agent 探针（存储 / 路径寻址 / execute 的 api 面）', entry: 'scripts/run-agent-ops-test.mjs', args: [] },
  { name: 'update 探针（更新链路）', entry: 'scripts/run-update-test.mjs', args: [] },
]

const failed = []
for (const step of STEPS) {
  console.log('\n=== ' + step.name + ' ===')
  const r = spawnSync(process.execPath, [path.join(root, step.entry), ...step.args], { cwd: root, stdio: 'inherit' })
  // A signal termination (killed) reports status null: that still counts as failure, not 0.
  // r.error means it never started at all (e.g. npm install not run, vitest missing from node_modules) —
  // the exit code alone would be opaque there, so the reason is printed too.
  if (r.error) console.log('起不来：' + r.error.message)
  if (r.status !== 0) failed.push(step.name + '（退出码 ' + (r.status ?? 'null') + '）')
}

if (failed.length) {
  console.log('\n测试未通过：' + failed.join('、'))
  process.exitCode = 1
} else {
  console.log('\nALL OK：' + STEPS.length + ' 套全过（' + STEPS.map((s) => s.name).join(' · ') + '）')
}
