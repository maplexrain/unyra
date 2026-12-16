/**
 * Release build: type check → renderer → main process (release mode) → installer bundle → (optional) publish to GitHub.
 *
 * Why not plain npm run build + electron-builder: the main process needs MOJI_RELEASE=1 to minify
 * and drop sourcemaps, and each platform sets env vars differently in npm scripts (Windows uses
 * set, Unix-like a prefix assignment). One Node script unifies this and spells out each step.
 *
 * Artifacts land in release/; all three must be uploaded for a complete release:
 *   Unyra-<version>-Setup.exe          installer
 *   Unyra-<version>-Setup.exe.blockmap for incremental download (missing it only means full download each time, no error)
 *   latest.yml                         update metadata: version + installer sha512
 * Every build produces the same package, with no buyer-specific customization — sell this one as-is.
 *
 * Usage:
 *   npm run release:win      build only, no upload
 *   npm run release:publish  build then upload to the public release repo (uses logged-in gh, no GH_TOKEN needed)
 *
 * Two channels (the client update strategy tiers by them; formats are pinned by the gates above):
 *   Stable = X.Y.Z without suffix; preview = X.Y.Z-beta.N. Publishing a preview just means editing
 *   the version and running release:publish as usual — the script marks it prerelease by `-` and
 *   does not take Latest.
 *   Developer test build = X.Y.Z-test (only released with `--developer-test`), also marked prerelease;
 *   it is not part of electron-updater stable/preview channels, only used to verify one update
 *   install on the preview client atom feed + latest.yml fallback path; regular users never receive it.
 *
 * **Why not electron-builder --publish**: in practice it aborts at the "create release" step with
 * 422 already_exists (even when the release does not exist), and once aborted latest.yml is never
 * generated — only one installer remains online, and the client reports "missing files required for
 * update". After hitting it twice the approach changed: build always uses --publish never (this step
 * writes latest.yml normally), and uploads go through gh. gh is already needed to write the Release
 * body and run the post-release self-check, so one fewer moving part.
 *
 * The publish config in electron-builder.yml must stay — it generates the app-update.yml inside the
 * installer (the client uses it to know where to fetch updates).
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { parse as parseYaml } from 'yaml'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const publish = process.argv.includes('--publish')
/** Only this explicit switch allows publishing X.Y.Z-test: it is a temporary build for developers to verify the update chain, not part of any stable channel. */
const developerTest = process.argv.includes('--developer-test')

function run(label, argv, env = {}) {
  console.log('[release] ' + label)
  const r = spawnSync(process.execPath, argv, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } })
  if (r.status !== 0) {
    console.error('[release] ' + label + ' 失败（退出码 ' + r.status + '）')
    process.exit(r.status ?? 1)
  }
}

/** Run a gh subcommand; returns success and output (does not exit on failure; the caller decides what to do). */
function gh(args) {
  const r = spawnSync('gh', args, { cwd: ROOT, encoding: 'utf-8' })
  const out = ((r.stdout ?? '') + (r.stderr ?? '')).trim()
  return { ok: r.status === 0, out }
}

function git(args) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf-8' })
  return r.status === 0 ? (r.stdout ?? '').trim() : ''
}

const version = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf-8')).version
const builder = parseYaml(readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf-8'))
const pub = builder.publish?.[0] ?? {}
const slug = pub.owner + '/' + pub.repo
const tag = 'v' + version
const exeName = 'Unyra-' + version + '-Setup.exe'

/**
 * Compare locally first: the version / filename / sha512 / size recorded in latest.yml must match
 * the installer just built. Stop here on mismatch — once uploaded, the client finds the checksum
 * fails, and it is too late by then.
 */
function checkLocalArtifacts() {
  const ymlPath = path.join(ROOT, 'release', 'latest.yml')
  const exePath = path.join(ROOT, 'release', exeName)
  for (const p of [ymlPath, exePath, exePath + '.blockmap']) {
    if (!existsSync(p)) {
      console.error('[release] 少了一个产物：' + path.relative(ROOT, p))
      process.exit(1)
    }
  }
  const meta = parseYaml(readFileSync(ymlPath, 'utf-8'))
  const buf = readFileSync(exePath)
  const sha = createHash('sha512').update(buf).digest('base64')
  const info = meta.files?.[0] ?? {}
  const bad =
    meta.version !== version || meta.path !== exeName || meta.sha512 !== sha || info.size !== buf.length
  if (bad) {
    console.error('[release] latest.yml 与刚构建出来的安装包对不上，已中止（传上去客户端会校验失败）：')
    console.error('          latest.yml: version=' + meta.version + ' path=' + meta.path + ' size=' + info.size)
    console.error('          实际安装包: ' + exeName + ' size=' + buf.length + ' sha512=' + sha)
    process.exit(1)
  }
  return [exePath, exePath + '.blockmap', ymlPath]
}

/**
 * The release carries the README badge version too: the badge is a hard-coded icon URL, previously
 * remembered and edited by hand; forgetting it silently expires like v0.4.10 shipping with README
 * still on v0.4.9. Prereleases do not touch the badge: Latest stays the latest stable (see
 * visibilityArgs below), and the badge aligns with it. The sync only edits local files, does not
 * block the release, and does not commit for anyone — the change rides back to main with the next PR.
 */
function syncReadmeBadge() {
  if (prerelease) {
    console.log('[release] 预发布不占用 Latest，README 徽章维持上一稳定版。')
    return
  }
  const readmePath = path.join(ROOT, 'README.md')
  const before = readFileSync(readmePath, 'utf-8')
  const after = before.replace(/([Rr]elease-v)[\w.]+-/, '$1' + version + '-')
  if (after === before) {
    console.error('[release] README 里没找到 release-v… 徽章，版本号没同步（徽章格式变过？）。')
    return
  }
  writeFileSync(readmePath, after)
  console.log('[release] README 徽章已同步到 v' + version + '——这个改动还没提交，记得随下一个 PR 带回去。')
}

if (publish) {
  // A few gates before publishing; they catch everything that only shows up after upload.
  if (version === '0.0.0') {
    console.error('[release] package.json 的 version 还是占位值 0.0.0，先定一个真版本号再发。')
    process.exit(1)
  }
  /*
 * Version format gate: the update strategy (stable / preview) treats the version as a channel marker.
 * The client tiers by "whether there is a prerelease suffix" (channelOfVersion in
 * electron/update-core.ts), and this script decides the Release prerelease flag by `-` too — so
 * the format must be pinned:
 *   Stable X.Y.Z (tag vX.Y.Z) → takes Latest, received by stable clients;
 *   Preview X.Y.Z-beta.N (tag vX.Y.Z-beta.N) → prerelease, does not take Latest,
 *     only preview-strategy clients receive it;
 *   Alpha X.Y.Z-alpha (or -alpha.N) → also prerelease, does not take Latest;
 *     alpha is another standard channel built into electron-updater, received by alpha-strategy clients.
 *   Developer test X.Y.Z-test (must be explicit --developer-test) → only for developers to verify updates.
 * Why only the first three are enabled by default: electron-updater GitHub provider has built-in
 * alpha/beta standard prerelease channels (see
 * node_modules/electron-updater/out/providers/GitHubProvider.js); other suffixes (rc / dev / test…)
 * are treated as custom channels. `-test` works because clients with allowPrerelease=true pick it
 * up from the atom feed and fall back to latest.yml when the custom test.yml is missing; but a
 * machine that installed the test build stays on the test channel, so it needs an explicit switch
 * and a clear "regular users must not download".
 */
  const stableFormat = /^\d+\.\d+\.\d+$/
  const betaFormat = /^\d+\.\d+\.\d+-beta\.\d+$/
  const alphaFormat = /^\d+\.\d+\.\d+-alpha(\.\d+)?$/
  const testFormat = /^\d+\.\d+\.\d+-test(\.\d+)?$/
  if (testFormat.test(version) && !developerTest) {
    console.error('[release] ' + version + ' 是开发者测试版，必须显式加 --developer-test 才允许发布。')
    process.exit(1)
  }
  if (developerTest && !testFormat.test(version)) {
    console.error('[release] --developer-test 只用于 X.Y.Z-test 版本号，当前是 ' + version)
    process.exit(1)
  }
  if (!stableFormat.test(version) && !betaFormat.test(version) && !alphaFormat.test(version) && !testFormat.test(version)) {
    console.error('[release] 版本号格式不符合发布约定：' + version)
    console.error('          正式版用 X.Y.Z（如 0.7.0）；尝鲜版用 X.Y.Z-beta.N（如 0.7.0-beta.1）；内测版用 X.Y.Z-alpha（如 0.7.0-alpha）；开发者测试版用 X.Y.Z-test 并加 --developer-test。')
    process.exit(1)
  }
  const dirty = git(['status', '--porcelain', '--untracked-files=no'])
  if (dirty) {
    console.error('[release] 工作区还有未提交的改动，先提交（发布出去的东西必须对得上某个 commit）：')
    console.error(dirty)
    process.exit(1)
  }
  const auth = gh(['auth', 'status'])
  if (!auth.ok) {
    console.error('[release] gh 没登录，先跑一次 gh auth login。')
    process.exit(1)
  }
  console.log('[release] 即将发布 v' + version + ' 到 ' + slug + '（会创建 GitHub Release 并上传三样产物）')
  if (developerTest) {
    console.log('[release] ⚠ 开发者测试版：pre-release / 不占 Latest；正文必须写明普通用户请勿下载。')
  }
}

run('类型检查（tsc -b）', [path.join(ROOT, 'node_modules/typescript/bin/tsc'), '-b'])
run('渲染层构建（vite build）', [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build'])
run('主进程构建（压缩、不带 sourcemap）', [path.join(ROOT, 'scripts/build-electron.mjs')], { MOJI_RELEASE: '1' })
// Always --publish never: uploads go through gh (rationale in the file header). This step writes latest.yml normally.
run('打包安装包（electron-builder · NSIS）', [
  path.join(ROOT, 'node_modules/electron-builder/cli.js'),
  '--win',
  'nsis',
  '--publish',
  'never',
])

console.log('')
if (!publish) {
  console.log('[release] 完成：release/' + exeName + '（含 .blockmap 与 latest.yml）')
  console.log('[release] 要发布就跑 npm run release:publish。')
  process.exit(0)
}

const files = checkLocalArtifacts()
const title = '归一 Unyra ' + tag + (developerTest ? '（开发者测试版）' : '')
/*
 * The release body is picked by version: release-notes/v0.1.1.md.
 * Why a versioned name instead of a fixed release-notes.md: a fixed file gets reused as-is in the
 * next release — the previous version notes ship as this version, with no error.
 * If not found, GitHub PR-generated notes are used; old copy is never silently reused.
 */
const notesFile = path.join(ROOT, 'release-notes', tag + '.md')
const notesArgs = existsSync(notesFile) ? ['--notes-file', notesFile] : ['--generate-notes']
/*
 * Prerelease (version with `-`, including beta / alpha / explicitly allowed test): mark prerelease
 * and do NOT take Latest — Latest stays the latest stable, so stable-strategy clients update checks
 * are not pushed toward preview. Aligned with the client side: the stable/preview tier definition is
 * likewise "whether there is a prerelease suffix", see electron/update-core.ts.
 */
const prerelease = version.includes('-')
const visibilityArgs = prerelease ? ['--prerelease'] : ['--latest']

console.log('[release] 创建 GitHub Release ' + tag + (prerelease ? '（预发布）' : ''))
let created = gh([
  'release', 'create', tag,
  '-R', slug,
  '--target', 'main',
  '--title', title,
  ...visibilityArgs,
  ...notesArgs,
  ...files,
])
if (!created.ok && /already exists|already_exists/i.test(created.out)) {
  // The last upload may have been partial (happened online): add files + edit the title, do not create a release again.
  console.log('[release] 这个 tag 的 Release 已经在了，改成补传文件并更新标题')
  const up = gh(['release', 'upload', tag, '-R', slug, '--clobber', ...files])
  if (!up.ok) {
    console.error('[release] 补传失败：' + up.out)
    process.exit(1)
  }
  created = gh(['release', 'edit', tag, '-R', slug, '--title', title, ...visibilityArgs, ...notesArgs])
}
if (!created.ok) {
  console.error('[release] 创建/更新 Release 失败：' + created.out)
  process.exit(1)
}
syncReadmeBadge()

// The last step is not a formality: if what shipped does not match the local build, exit non-zero (see verify-release.mjs).
run('发布后自检（线上 vs 本地）', [path.join(ROOT, 'scripts/verify-release.mjs')])

console.log('')
console.log('[release] 完成：https://github.com/' + slug + '/releases/tag/' + tag)
if (existsSync(notesFile)) {
  console.log('[release] 正文取自 release-notes/' + tag + '.md。')
} else {
  console.log('[release] 正文是 GitHub 按 PR 自动生成的；想自己写就放一份 release-notes/' + tag + '.md 再发，')
  console.log('          或者发完用 gh release edit ' + tag + ' -R ' + slug + ' --notes-file <文件> 改。')
}
