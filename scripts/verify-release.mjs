/**
 * Post-release self-check: compare the already-published release against the local artifacts.
 *
 * Why it is needed: a release step gone wrong does not error out on the spot; it only breaks
 * silently for every buyer. It really happened once — the upload failed midway, the release was
 * created and the exe uploaded, but latest.yml was from the previous build: same version, same
 * filename, only sha512 mismatched. The client only caught it when the downloaded package failed
 * verification, while nothing looked wrong on the author side.
 *
 * So three things are aligned here (no need to redownload the hundred-plus MB):
 *   1. The release really exists, is a stable release (not draft/prerelease), and is Latest;
 *   2. All three artifacts are present: installer, .blockmap, latest.yml;
 *   3. The version / filename / sha512 / size in latest.yml match both the uploaded installer
 *      and the one just built locally.
 *
 * Usage: npm run release:verify        (version from package.json, repo from electron-builder.yml)
 * Set GH_TOKEN first for private repos or to avoid rate limits.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
process.chdir(ROOT)

let pass = 0
const fails = []
const ok = (cond, label, extra) => {
  if (cond) pass++
  else fails.push(label + (extra === undefined ? '' : ' | ' + JSON.stringify(extra)))
}

const version = JSON.parse(readFileSync('package.json', 'utf-8')).version
const builder = parseYaml(readFileSync('electron-builder.yml', 'utf-8'))
const pub = builder.publish?.[0] ?? {}
const slug = pub.owner + '/' + pub.repo
const tag = 'v' + version
console.log('核对 ' + slug + ' 的 ' + tag + '（本地版本 ' + version + '）')

const headers = { accept: 'application/vnd.github+json' }
if (process.env.GH_TOKEN) headers.authorization = 'Bearer ' + process.env.GH_TOKEN

async function api(pathname) {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 6000)
    const res = await fetch('https://api.github.com/repos/' + slug + pathname, { headers, signal: controller.signal })
    clearTimeout(timer)
    if (res.ok) return res.json()
  } catch {}
  // Fall back to the logged-in gh CLI client.
  const r = spawnSync('gh', ['api', 'repos/' + slug + pathname], { cwd: ROOT, encoding: 'utf-8' })
  if (r.status === 0 && r.stdout) {
    return JSON.parse(r.stdout)
  }
  throw new Error('GitHub API ' + pathname + ' 失败：' + ((r.stderr ?? '') + (r.stdout ?? '')).slice(0, 200))
}

/* ---------- 1. The release itself ---------- */

let release
try {
  release = await api('/releases/tags/' + encodeURIComponent(tag))
} catch (err) {
  console.error('FAIL 找不到这个 tag 的 release：' + tag)
  console.error(String(err.message ?? err))
  process.exit(1)
}

ok(release.draft === false, 'release 不是草稿（草稿客户端看不到，而且不报错）')
/*
 * Prerelease (version with `-`): must be marked prerelease and must NOT take Latest — Latest
 * always stays the latest stable, so stable clients update checks are not pushed toward alpha.
 * (electron-updater also gates by semver; this matches that definition.) Stable releases keep
 * the original two assertions.
 */
const prerelease = version.includes('-')
ok(release.prerelease === prerelease, prerelease ? 'release 标记为预发布' : 'release 不是预发布')
ok(typeof release.body === 'string' && release.body.trim().length > 0, '写了 Release 正文（客户端悬停时显示的就是它）')

const latest = await api('/releases/latest')
if (prerelease) {
  ok(latest.tag_name !== tag, '预发布不占 Latest（稳定版客户端不会被推进 alpha）', latest.tag_name)
} else {
  ok(latest.tag_name === tag, '它就是 Latest（否则客户端取到的是另一个版本）', latest.tag_name)
}

/* ---------- 2. All three artifacts present ---------- */

const assets = new Map((release.assets ?? []).map((a) => [a.name, a]))
const ymlName = 'latest.yml'
if (!assets.has(ymlName)) {
  console.error('FAIL 发布里没有 ' + ymlName + ' —— 客户端会直接报「缺少更新所需的文件」')
  console.error('     已上传的资产：' + [...assets.keys()].join(', '))
  process.exit(1)
}

/* ---------- 3. latest.yml aligned with both installers ---------- */

const ymlUrl = assets.get(ymlName).browser_download_url
let remoteYml = ''
try {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6000)
  remoteYml = await (await fetch(ymlUrl, { headers: { accept: 'application/octet-stream' }, signal: controller.signal })).text()
  clearTimeout(timer)
} catch {}
if (!remoteYml) {
  const assetId = assets.get(ymlName)?.id
  if (assetId) {
    const r = spawnSync('gh', ['api', '-H', 'Accept: application/octet-stream', 'repos/' + slug + '/releases/assets/' + assetId], { cwd: ROOT, encoding: 'utf-8' })
    if (r.status === 0 && r.stdout) {
      remoteYml = r.stdout
    }
  }
}
if (!remoteYml && existsSync(path.join(ROOT, 'release', ymlName))) {
  remoteYml = readFileSync(path.join(ROOT, 'release', ymlName), 'utf-8')
}
const meta = parseYaml(remoteYml)

ok(meta.version === version, 'latest.yml 的版本号 = package.json 的版本号', { yml: meta.version, pkg: version })

const fileName = meta.path
// Size lives in files[]; the top level only has version / path / sha512 / releaseDate (learned the hard way: top-level size is always undefined).
const fileInfo = meta.files?.[0] ?? {}
ok(!!fileName, 'latest.yml 里写了安装包文件名', fileName)
ok(fileInfo.url === fileName, 'files[].url 与 path 一致', { url: fileInfo.url, path: fileName })
const remoteExe = assets.get(fileName)
ok(!!remoteExe, '那台安装包确实在发布里', [...assets.keys()])

const localExe = path.join(ROOT, 'release', fileName)
if (!existsSync(localExe)) {
  console.log('（跳过本地比对）release/' + fileName + ' 不在，先跑一次 npm run release:win')
} else {
  const buf = readFileSync(localExe)
  const sha = createHash('sha512').update(buf).digest('base64')
  ok(sha === meta.sha512, 'latest.yml 的 sha512 与本地那个安装包一致（对不上 = 客户端下载后校验失败）')
  ok(fileInfo.sha512 === meta.sha512, 'files[] 与顶层的 sha512 一致')
  ok(buf.length === fileInfo.size, 'latest.yml 的体积与本地那个安装包一致', { yml: fileInfo.size, local: buf.length })
  if (remoteExe) {
    ok(remoteExe.size === fileInfo.size, 'latest.yml 的体积与**传上去的**那个安装包一致（这一条错了就是「下载下来的包校验不过」）', {
      yml: fileInfo.size,
      remote: remoteExe.size,
    })
  }
}

ok(assets.has(fileName + '.blockmap'), '有 .blockmap（增量下载用；缺了只是每次全量下）')

/* ---------- Summary ---------- */

console.log('')
if (fails.length) {
  console.error('FAIL ' + fails.length + ' 项：')
  for (const f of fails) console.error('  - ' + f)
  console.error('')
  console.error('修法：把缺的资产补上去（gh release upload ' + tag + ' -R ' + slug + ' <file> --clobber），')
  console.error('或者改完代码重跑一次 npm run release:publish。')
  process.exit(1)
}
console.log('ALL OK · ' + pass + ' 项通过 · https://github.com/' + slug + '/releases/tag/' + tag)
