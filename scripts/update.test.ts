/**
 * Regression probes for auto-update: run directly in Node, no Electron and no real network needed.
 *
 * A mistake in the update layer shows up **away from the faulty spot**: on the buyer's side only a
 * 'already up to date' forever, with no log explaining why. So this pins down several things that
 * don't fail loudly even when wrong:
 *
 * 1. **Release config consistency**: which repository the installer actually fetches from
 *    (electron-builder.yml), where the UI 'release page' points (update-core's RELEASE_REPO), and the
 *    artifact filenames — getting any of the three out of sync fails silently; updates simply never
 *    arrive. releaseType is especially insidious: the default is draft, and drafts don't appear in
 *    releases/latest, equivalent to publishing nothing.
 * 2. **Failure classification**: the user sees one sentence; investigation relies on the classification.
 *    Misclassifying (saying 'network unreachable' for 'nothing published in the repository') sends
 *    people down the completely wrong path.
 * 3. **Check timing**: when to query the update source (the startup check, the 5-minute poll, the manual
 *    check). Wrong here shows up as 'auto-update disabled but still phoning home', or 'ran all day and
 *    never got a new version' — neither errors out.
 * 4. **Update track (stable / preview)**: versions are tiered by prerelease suffix; which tiers each
 *    track accepts. Wrong here shows up as 'stable users receive a preview build', or 'preview users
 *    miss new preview builds' — neither fails loudly; it just looks like 'no new version'.
 * 5. **Build artifact self-check**: the version, filename, and sha512 in latest.yml must match the
 *    actual exe. This is the easiest and most expensive link in the update chain — if discovered after
 *    a real release, every client stalls on download. This section is skipped when release/ does not
 *    exist.
 *
 * Run: node scripts/run-update-test.mjs (see test:update in package.json)
 * This reads config files and artifacts in the repo, so it must run from the repo root (the runner
 * chdirs itself).
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { parse as parseYaml } from 'yaml'
import {
  FIRST_CHECK_DELAY_MS,
  POLL_INTERVAL_MS,
  RELEASE_REPO,
  UPDATE_CHANNELS,
  channelAllowsVersion,
  channelOfVersion,
  failDetailOf,
  failReasonOf,
  isUpdateChannel,
  notesText,
  releasePageUrl,
  shouldCheck,
  type UpdatePhase,
} from '../electron/update-core'

let pass = 0
const fails: string[] = []
let skipped = 0
function ok(cond: boolean, label: string, extra?: unknown) {
  if (cond) pass++
  else fails.push(label + (extra === undefined ? '' : ' | ' + JSON.stringify(extra)))
}
function skip(label: string) {
  skipped++
  console.log('  （跳过）' + label)
}

// run-update-test.mjs chdirs to the repo root, so this uses cwd rather than import.meta.url
// (the test is imported as a data: URL, so import.meta.url points at that data: string and no path can be resolved)
const ROOT = process.cwd()
const readYaml = (rel: string) => parseYaml(readFileSync(path.join(ROOT, rel), 'utf-8'))

/* ---------- 1. Release config consistency ---------- */

console.log('1. 发布配置')

interface PublishEntry {
  provider?: string
  owner?: string
  repo?: string
  releaseType?: string
}
const builder = readYaml('electron-builder.yml') as {
  publish?: PublishEntry[]
  win?: { artifactName?: string }
  nsis?: Record<string, unknown>
}

const pub = builder.publish?.[0]
ok(!!pub, 'electron-builder.yml 配了 publish（没有它，安装包里不会有 app-update.yml）')
ok(pub?.provider === 'github', 'publish provider 是 github', pub?.provider)
ok(
  pub?.owner === 'maplexrain' && pub?.repo === 'unyra',
  'publish 指向开源发布仓库 maplexrain/unyra',
  pub?.owner + '/' + pub?.repo,
)
// Only 'release' shows up in releases/latest and releases.atom; a draft counts as unpublished
ok(pub?.releaseType === 'release', 'releaseType 是 release（draft 检查更新看不到）', pub?.releaseType)
ok(
  (pub?.owner ?? '') + '/' + (pub?.repo ?? '') === RELEASE_REPO,
  'publish 的仓库与 update-core 的 RELEASE_REPO 是同一个',
  RELEASE_REPO,
)

const artifact = builder.win?.artifactName ?? ''
ok(artifact.includes('${version}'), '产物文件名里带版本号', artifact)
ok(/^[\x20-\x7e]+$/.test(artifact), '产物文件名是纯 ASCII（中文名容易在下载链路上变乱码）', artifact)
// The GitHub provider replaces spaces in filenames with -, and a mismatch 404s. This requires there are no spaces to begin with
ok(!/\s/.test(artifact), '产物文件名里没有空格', artifact)

// The updater must not touch user data: the data directory holds teaching documents and all user files
ok(
  builder.nsis?.deleteAppDataOnUninstall === false,
  '卸载不删用户数据（升级/卸载都不该碰教学文档）',
  builder.nsis?.deleteAppDataOnUninstall,
)

/* ---------- 2. Release notes assembly ---------- */

console.log('2. 更新说明')

ok(notesText('<p>新增了学习树</p>') === '<p>新增了学习树</p>', 'HTML 原样保留（消毒是渲染层的事）')
ok(notesText('  \n ') === undefined, '只有空白 → 没有说明')
ok(notesText(undefined) === undefined, 'null/undefined → 没有说明')
ok(notesText('No content.') === 'No content.', '这层不管 GitHub 的占位串（electron-updater 已经处理过）')
ok(
  notesText([
    { version: '1.0.2', note: '修了 A' },
    { version: '1.0.1', note: '修了 B' },
  ]) === '修了 A\n修了 B',
  '数组形状（跨版本变更日志）拼成一段',
)
ok(notesText([{ version: '1.0.0', note: '' }, { version: '0.9.0' }]) === undefined, '数组里全是空 → 没有说明')
ok(notesText(42) === undefined, '不是字符串也不是数组 → 没有说明')

/* ---------- 3. Release page URL ---------- */

console.log('3. 发布页地址')

ok(
  releasePageUrl({ version: '1.0.2' }) === 'https://github.com/' + RELEASE_REPO + '/releases/tag/v1.0.2',
  '没有 tag 时按约定拼 v + version',
)
ok(
  releasePageUrl({ version: '1.0.2', tag: 'v1.0.2-beta.1' }).endsWith('/tag/v1.0.2-beta.1'),
  'feed 里给了 tag 就用它（GitHub 上的 tag 未必正好是 v + version）',
)
ok(releasePageUrl({ version: '1.0.2', tag: '  ' }).endsWith('/tag/v1.0.2'), '空白 tag 当作没给')
ok(
  releasePageUrl({ version: '1.0.2', tag: 'v1/../evil' }).includes('v1%2F..%2Fevil'),
  'tag 会被转义，拼不出别的路径',
)

/* ---------- 4. Failure classification ---------- */

console.log('4. 失败归类')

const coded = (code: string) => Object.assign(new Error('boom'), { code })
ok(failReasonOf(coded('ERR_UPDATER_LATEST_VERSION_NOT_FOUND')) === 'no-release', '找不到 latest → 没发布过')
ok(failReasonOf(coded('ERR_UPDATER_NO_PUBLISHED_VERSIONS')) === 'no-release', '没有已发布版本 → 没发布过')
// Found in practice: when the repository exists but no version has been published, that library throws a bare Error with **no code**,
// and it hits every startup before the author's first publish; it must be classified as 'never published', not 'unrecognized'
ok(
  failReasonOf(new Error('No published versions on GitHub')) === 'no-release',
  'atom feed 里一条 entry 都没有（仓库刚建好）→ 没发布过',
)
ok(failReasonOf(coded('ERR_UPDATER_CHANNEL_FILE_NOT_FOUND')) === 'not-found', '发行版里缺 latest.yml')
ok(failReasonOf(coded('ERR_UPDATER_ASSET_NOT_FOUND')) === 'not-found', '发行版里缺安装包')
ok(failReasonOf(coded('ERR_CHECKSUM_MISMATCH')) === 'checksum', 'sha512 对不上')
ok(failReasonOf(coded('ERR_UPDATER_INVALID_SIGNATURE')) === 'checksum', '签名校验没过')
ok(failReasonOf(coded('ETIMEDOUT')) === 'network', '超时算网络问题')
ok(failReasonOf(coded('ENOTFOUND')) === 'network', 'DNS 解析不出来算网络问题')
ok(failReasonOf(coded('ECONNRESET')) === 'network', '连接被重置算网络问题')
ok(failReasonOf(coded('ERR_UPDATER_INVALID_RELEASE_FEED')) === 'network', 'feed 读不出来算网络问题')
ok(failReasonOf(coded('ENOSPC')) === 'download', '磁盘满算下载失败')
ok(failReasonOf(Object.assign(new Error('403'), { statusCode: 403 })) === 'not-found', 'HTTP 403 → 拿不到')
ok(failReasonOf(Object.assign(new Error('500'), { statusCode: 500 })) === 'http', 'HTTP 5xx → 服务器错')
ok(failReasonOf(new Error('???')) === 'unknown', '认不出来 → unknown')
ok(failReasonOf(null) === 'unknown', 'null 也不该炸')
ok(failReasonOf('boom') === 'unknown', '字符串也不该炸')
ok(failDetailOf(new Error('boom')) === 'boom', '详情取 Error.message')
ok(failDetailOf('boom') === 'boom', '详情取字符串本身')
ok(failDetailOf({ a: 1 }) === '{"a":1}', '详情把对象序列化')

/* ---------- 5. When to query the update source ---------- */

console.log('5. 检查时机')

ok(POLL_INTERVAL_MS === 5 * 60 * 1000, '轮询间隔是 5 分钟', POLL_INTERVAL_MS)
ok(FIRST_CHECK_DELAY_MS >= 1000, '启动后那一次不跟首屏抢时间', FIRST_CHECK_DELAY_MS)

// Automatic (startup check + polling): with the switch off, no request is sent at all — 'do not disturb' must include this
ok(shouldCheck('idle', 'auto', true) === true, '开着自动更新：空闲时会去查')
ok(shouldCheck('idle', 'auto', false) === false, '关掉自动更新：轮询与启动检查都不查')
ok(shouldCheck('disabled', 'auto', true) === false, '开发运行 / 非 Windows 不查')
ok(shouldCheck('error', 'auto', true) === true, '上次出错之后，下一次轮询会自己再试')

// Manual: the explicit click by the user, and should really query at any time
ok(shouldCheck('idle', 'manual', false) === true, '关掉自动更新后，手动检查仍然可用')
ok(shouldCheck('error', 'manual', false) === true, '出错之后可以手动重试')
ok(shouldCheck('disabled', 'manual', true) === false, '这个构建压根不参与，手动也不查')

// Busy or already downloaded: don't re-query, otherwise the UI looks like something is wrong
for (const phase of ['checking', 'downloading', 'installing', 'ready'] as const) {
  ok(shouldCheck(phase, 'auto', true) === false, phase + ' 期间轮询不重复检查')
  ok(shouldCheck(phase, 'manual', true) === false, phase + ' 期间手动也不重复检查')
}
// On 'found but not downloaded', re-checking is allowed: a newer version may have shipped meanwhile
ok(shouldCheck('available', 'auto', true) === true, '停在「可下载」时仍然会查')
const phases: UpdatePhase[] = ['disabled', 'idle', 'checking', 'available', 'downloading', 'ready', 'installing', 'error']
ok(phases.length === 8, '相位就是这八档（渲染层与 preload 各镜像了一份，改动要同步）')

/* ---------- 6. Update track (stable / preview) ---------- */

console.log('6. 更新策略')

ok(
  UPDATE_CHANNELS.length === 2 && UPDATE_CHANNELS[0] === 'stable' && UPDATE_CHANNELS[1] === 'beta',
  '策略就是正式版与尝鲜版两档',
  UPDATE_CHANNELS,
)
ok(isUpdateChannel('stable') && isUpdateChannel('beta'), '两档都是合法值')
ok(
  !isUpdateChannel('nightly') && !isUpdateChannel('') && !isUpdateChannel(null) && !isUpdateChannel(true),
  '认不出来的值不算合法（回落默认值的活由 storage 那侧干）',
)

// Version tiering: the criterion is the prerelease suffix — same rule as release.mjs detecting prerelease by `-`
ok(channelOfVersion('0.7.0') === 'stable', 'X.Y.Z 分到正式版')
ok(channelOfVersion('0.7.0-beta.1') === 'beta', 'X.Y.Z-beta.N 分到尝鲜版')

// Which versions each track accepts: for the stable strategy this is the second line of defense beyond allowPrerelease=false
ok(channelAllowsVersion('stable', '0.7.0') === true, '正式策略收正式版')
ok(channelAllowsVersion('stable', '0.7.0-beta.1') === false, '正式策略不收尝鲜版（发布端误标 Latest 也挡得住）')
ok(channelAllowsVersion('beta', '0.7.0') === true, '尝鲜策略收正式版')
ok(channelAllowsVersion('beta', '0.7.0-beta.1') === true, '尝鲜策略也收尝鲜版——「静默下载所有更新」')
ok(channelAllowsVersion('beta', '0.7.0-rc.1') === true, '尝鲜策略不挑预发布后缀（收不收由库的通道逻辑再把关）')

/* ---------- 7. Build artifact self-check ---------- */

console.log('7. 构建产物（release/）')

const releaseDir = path.join(ROOT, 'release')
const pkgVersion = (JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf-8')) as { version: string })
  .version

// The version format is part of the release convention (release.mjs runs the same gate before publishing; here it's checked against the current repo)
ok(
  /^\d+\.\d+\.\d+$/.test(pkgVersion) ||
    /^\d+\.\d+\.\d+-beta\.\d+$/.test(pkgVersion) ||
    /^\d+\.\d+\.\d+-alpha(\.\d+)?$/.test(pkgVersion) ||
    /^\d+\.\d+\.\d+-test(\.\d+)?$/.test(pkgVersion) ||
    /^\d+\.\d+\.\d+-\d+$/.test(pkgVersion),
  'package.json 的版本号符合发布约定（正式版 X.Y.Z / 尝鲜版 X.Y.Z-beta.N / 内测版 X.Y.Z-alpha / 开发者测试版 X.Y.Z-test / 临时修复版 X.Y.Z-N）',
  pkgVersion,
)

if (!existsSync(path.join(releaseDir, 'latest.yml'))) {
  skip('release/latest.yml 不存在（先跑一次 npm run release:win）')
} else {
  const meta = parseYaml(readFileSync(path.join(releaseDir, 'latest.yml'), 'utf-8')) as {
    version?: string
    path?: string
    sha512?: string
    files?: { url?: string; sha512?: string; size?: number }[]
  }
  ok(meta.version === pkgVersion, 'latest.yml 的版本号 = package.json 的版本号', {
    latest: meta.version,
    pkg: pkgVersion,
  })
  const file = path.join(releaseDir, meta.path ?? '')
  ok(!!meta.path && existsSync(file), 'latest.yml 指向的安装包在 release/ 里', meta.path)
  if (meta.path && existsSync(file)) {
    const hash = createHash('sha512').update(readFileSync(file)).digest('base64')
    ok(hash === meta.sha512, 'latest.yml 的 sha512 与实际安装包一致')
    ok(meta.files?.[0]?.sha512 === meta.sha512, 'files[] 与顶层的 sha512 一致')
    ok(meta.files?.[0]?.size === statSync(file).size, 'latest.yml 登记的体积与实际一致')
    ok(!/[^\x20-\x7e]/.test(meta.path), '安装包文件名是纯 ASCII', meta.path)
    // Incremental downloads need it; its absence doesn't error, just means a full download every time
    ok(existsSync(file + '.blockmap'), '有 .blockmap（增量下载用；缺了只是每次全量）')
  }

  const appUpdate = path.join(releaseDir, 'win-unpacked/resources/app-update.yml')
  if (!existsSync(appUpdate)) {
    skip('release/win-unpacked/resources/app-update.yml 不存在（打包版才会生成）')
  } else {
    const cfg = parseYaml(readFileSync(appUpdate, 'utf-8')) as {
      provider?: string
      owner?: string
      repo?: string
      updaterCacheDirName?: string
    }
    // This is the config that actually takes effect **after installation on the user's machine**: pointing it somewhere wrong means updates never arrive
    ok(cfg.provider === 'github', 'app-update.yml 的 provider 是 github', cfg.provider)
    ok(
      (cfg.owner ?? '') + '/' + (cfg.repo ?? '') === RELEASE_REPO,
      'app-update.yml 指向公开的发布仓库（打包版按它取更新）',
      cfg.owner + '/' + cfg.repo,
    )
    ok(!!cfg.updaterCacheDirName, 'app-update.yml 里有 updaterCacheDirName', cfg.updaterCacheDirName)
  }
}

/* ---------- Summary ---------- */

console.log('')
if (fails.length) {
  console.error('FAIL ' + fails.length + ' 项：')
  for (const f of fails) console.error('  - ' + f)
  process.exit(1)
}
console.log('ALL OK · ' + pass + ' 项断言通过' + (skipped ? '，跳过 ' + skipped + ' 项' : ''))
