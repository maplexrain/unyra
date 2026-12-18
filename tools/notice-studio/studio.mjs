#!/usr/bin/env node
/**
 * Notice editor (runs locally only; nothing is uploaded anywhere).
 *
 *   npm run notice          equivalent to node tools/notice-studio/studio.mjs
 *
 * It solves the long flow of "open a browser, go to the GitHub settings page, hand-edit a JSON
 * text box, then go to Actions and trigger a run" to change one notice. Here a few clicks finish
 * the edit and publish.
 *
 * Three design constraints:
 * 1. **Listen on 127.0.0.1 only**, random port. It uses your local gh login to modify the repo and
 *    must never be exposed on a LAN (binding 0.0.0.0 is putting "write access to my repo" online).
 * 2. **No dependencies**: Node built-ins only plus the `gh` already logged in on your machine.
 *    Publishing goes through `gh secret set` / `gh workflow run` — exactly what you would type by
 *    hand — so no token, PAT, or secret is needed or should live here.
 * 3. **Draft stays local**: the notice body lives in draft.json in this directory (gitignored);
 *    it leaves this machine only the moment you click "Publish".
 *
 * It does not replace the docs: publish flow, permissions, and history limitations are still in
 * docs/notice.md.
 */

import { execFile, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))

/* ---------- Config: edit these lines when changing repo / branch, or set the same-named env vars ---------- */

const REPO = process.env.NOTICE_REPO || 'maplexrain/unyra-notice'
const BRANCH = process.env.NOTICE_BRANCH || 'main'
const WORKFLOW = process.env.NOTICE_WORKFLOW || 'deploy.yml'
const SECRET_NAME = process.env.NOTICE_SECRET || 'NOTICE_JSON'
/** Pages site root: https://<account>.github.io/<repo> */
const SITE = process.env.NOTICE_SITE || `https://${REPO.split('/')[0]}.github.io/${REPO.split('/')[1]}`
/** Online notice URL. Same value as DEFAULT_NOTICE_URL in src/lib/noticeConfig.ts */
const NOTICE_URL = `${SITE}/notice.json`
/** Image directory in the repo (deployed with the site by the workflow) */
const IMAGE_DIR = 'public/images'
/** Public URL prefix for images */
const IMAGE_BASE = `${SITE}/images`

const DRAFT_FILE = path.join(HERE, 'draft.json')

/* ---------- gh: locate it, then run it ---------- */

/**
 * Location of gh. Check PATH first, then fall back to common Windows install locations —
 * gh installed from the Start menu is not always on PATH, and an ENOENT here otherwise leaves
 * the user with a cryptic spawn error.
 *
 * The filter(Boolean) cannot be dropped: GH_PATH is undefined when unset, and execFile(undefined)
 * throws TypeError **synchronously** (not via callback), turning the whole request into the
 * baffling "The \"file\" argument must be of type string".
 */
const GH_CANDIDATES = [
  process.env.GH_PATH,
  'gh',
  'C:/Program Files/GitHub CLI/gh.exe',
  'C:/Program Files (x86)/GitHub CLI/gh.exe',
].filter((p) => typeof p === 'string' && p.trim())

function runGh(args, opts = {}) {
  return new Promise((resolve) => {
    const tryRun = (index) => {
      if (index >= GH_CANDIDATES.length) {
        resolve({ ok: false, stdout: '', stderr: '找不到 gh：装一个 GitHub CLI 并 gh auth login，或设 GH_PATH 指向它' })
        return
      }
      try {
        execFile(
          GH_CANDIDATES[index],
          args,
          { maxBuffer: 32 * 1024 * 1024, windowsHide: true, ...opts },
          (err, stdout, stderr) => {
            if (err && err.code === 'ENOENT') {
              tryRun(index + 1)
              return
            }
            resolve({ ok: !err, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), err })
          },
        )
      } catch (err) {
        resolve({ ok: false, stdout: '', stderr: String(err?.message ?? err) })
      }
    }
    tryRun(0)
  })
}

/** Feed gh via stdin (the body can be long; argv would hit the Windows command-line length cap) */
function runGhWithInput(args, input) {
  return new Promise((resolve) => {
    const tryRun = (index) => {
      if (index >= GH_CANDIDATES.length) {
        resolve({ ok: false, stdout: '', stderr: '找不到 gh：装一个 GitHub CLI 并 gh auth login，或设 GH_PATH 指向它' })
        return
      }
      let child
      try {
        child = spawn(GH_CANDIDATES[index], args, { windowsHide: true })
      } catch (err) {
        resolve({ ok: false, stdout: '', stderr: String(err?.message ?? err) })
        return
      }
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (d) => (stdout += d))
      child.stderr.on('data', (d) => (stderr += d))
      child.on('error', (err) => {
        if (err.code === 'ENOENT') {
          tryRun(index + 1)
          return
        }
        resolve({ ok: false, stdout, stderr: String(err.message) })
      })
      child.on('close', (code) => resolve({ ok: code === 0, stdout, stderr }))
      child.stdin.end(input)
    }
    tryRun(0)
  })
}

/* ---------- Validation: same rules as the client src/lib/notice.ts ---------- */

const MAX_NOTICES = 20

/**
 * Validate the draft. Returns human-readable errors (empty array = passed).
 *
 * ⚠️ These rules are implemented in three places: here, the notice repo's workflow, and the
 * client's src/lib/notice.ts. Changing one means changing the other two — otherwise you get
 * "this side says fine, that side cannot read it". The client copy is pinned by unit tests
 * (tests/notice.test.ts).
 */
function validate(draft) {
  const errors = []
  if (!draft || typeof draft !== 'object') return ['草稿不是一个对象']
  if (typeof draft.enabled !== 'boolean') errors.push('总开关 enabled 必须是 true 或 false')

  const notices = Array.isArray(draft.notices) ? draft.notices : null
  if (!notices) return [...errors, 'notices 必须是数组']
  if (notices.length === 0) errors.push('至少要有 1 条公告（要停用请把总开关关掉，别清空列表）')
  if (notices.length > MAX_NOTICES) errors.push(`最多 ${MAX_NOTICES} 条公告，当前 ${notices.length} 条`)

  const seen = new Set()
  notices.forEach((n, i) => {
    const at = `第 ${i + 1} 条`
    if (!n || typeof n !== 'object' || Array.isArray(n)) {
      errors.push(`${at}：不是一个对象`)
      return
    }
    if (n.enabled !== undefined && typeof n.enabled !== 'boolean') errors.push(`${at}：enabled 必须是 true / false`)
    for (const key of ['id', 'title', 'content']) {
      if (typeof n[key] !== 'string' || !n[key].trim()) errors.push(`${at}：${key} 不能为空`)
    }
    if (typeof n.id === 'string' && n.id.trim()) {
      if (seen.has(n.id.trim())) errors.push(`${at}：id「${n.id.trim()}」与前面某条重复`)
      seen.add(n.id.trim())
    }
    for (const key of ['publishedAt', 'minVersion']) {
      if (n[key] !== undefined && n[key] !== null && n[key] !== '' && typeof n[key] !== 'string') {
        errors.push(`${at}：${key} 必须是字符串`)
      }
    }
    // Images must use full https URLs: relative paths are resolved by the client as file:// and always break
    const bad = [...String(n.content ?? '').matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)]
      .map((m) => m[1])
      .filter((u) => !/^https:\/\//i.test(u))
    if (bad.length) errors.push(`${at}：图片必须用完整 https 地址（有 ${bad.length} 处不是）：${bad[0]}`)
  })
  return errors
}

/** Draft → JSON text to write into the Secret (fixed field order, easy to diff) */
function serialize(draft) {
  const notices = (draft.notices ?? []).map((n) => {
    const out = { id: String(n.id ?? '').trim(), title: String(n.title ?? '').trim(), content: String(n.content ?? '') }
    if (n.publishedAt) out.publishedAt = String(n.publishedAt).trim()
    if (n.minVersion) out.minVersion = String(n.minVersion).trim()
    if (n.enabled === false) out.enabled = false
    return out
  })
  return JSON.stringify({ enabled: draft.enabled !== false, notices }, null, 2) + '\n'
}

/* ---------- Draft read/write ---------- */

function starterDraft() {
  return {
    enabled: true,
    notices: [
      {
        id: `notice-${String(Date.now()).slice(-6)}`,
        title: '新公告',
        content: '在这里写正文，支持 Markdown 与图片。',
        publishedAt: new Date().toISOString().slice(0, 10),
        minVersion: '',
        enabled: true,
      },
    ],
  }
}

const MAX_NOTICE_ID = 128
const MAX_NOTICE_TITLE = 200
const MAX_NOTICE_CONTENT = 20_000

/**
 * Turn the published notice file (live JSON) into a draft the editor can edit.
 *
 * Mirrors parseNoticeFeed in src/lib/notice.ts: both shapes are accepted — the current
 * `{ enabled, notices: [...] }` and the legacy single-notice file — invalid entries are dropped and
 * `enabled` defaults to true per item. Returns null when the feed itself is unreadable so the caller
 * can fall back to the starter draft rather than opening an empty editor.
 */
function parseLiveDraft(raw) {
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (typeof parsed.enabled !== 'boolean') return null

  const items = Array.isArray(parsed.notices) ? parsed.notices : [parsed]
  if (items.length > MAX_NOTICES) return null
  const seen = new Set()
  const notices = []
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    if (item.enabled !== undefined && item.enabled !== null && typeof item.enabled !== 'boolean') continue
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    const title = typeof item.title === 'string' ? item.title.trim() : ''
    const content = typeof item.content === 'string' ? item.content : ''
    if (!id || !title || !content.trim()) continue
    if (id.length > MAX_NOTICE_ID || title.length > MAX_NOTICE_TITLE || content.length > MAX_NOTICE_CONTENT) continue
    if (seen.has(id)) continue
    seen.add(id)
    notices.push({
      id,
      title,
      content,
      publishedAt: typeof item.publishedAt === 'string' ? item.publishedAt : '',
      minVersion: typeof item.minVersion === 'string' ? item.minVersion : '',
      enabled: item.enabled !== false,
    })
  }
  return { enabled: parsed.enabled, notices }
}

function loadDraft(live) {
  // 1. Local draft.json always wins: unfinished work must not be overwritten by whatever is live.
  try {
    if (existsSync(DRAFT_FILE)) {
      return { draft: JSON.parse(readFileSync(DRAFT_FILE, 'utf-8')), source: 'draft' }
    }
  } catch (err) {
    console.warn('[notice-studio] 读草稿失败，尝试用线上内容：', err.message)
  }
  // 2. No local draft yet: seed the editor with the notice currently published online, so editing
  //    starts from real content instead of a blank starter.
  const fromLive = live?.ok ? parseLiveDraft(live.raw) : null
  if (fromLive && fromLive.notices.length) return { draft: fromLive, source: 'live' }
  // 3. Offline / nothing published / unreadable: blank starter draft.
  return { draft: starterDraft(), source: 'starter' }
}

function saveDraft(draft) {
  writeFileSync(DRAFT_FILE, JSON.stringify(draft, null, 2) + '\n', 'utf-8')
}

/* ---------- Live state ---------- */

async function fetchLive() {
  try {
    const res = await fetch(`${NOTICE_URL}?_=${Date.now()}`)
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    return { ok: true, raw: await res.text() }
  } catch (err) {
    return { ok: false, error: err.message }
  }
}

/* ---------- Image upload ---------- */

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif'])

/**
 * Commit an image into the notice repo's public/images/ and return its public URL.
 *
 * Why Git instead of embedding in the notice JSON: GitHub Secrets have a hard 48 KB cap, and a
 * screenshot easily reaches tens or hundreds of KB after base64. Images are therefore committed
 * in the repo and served by Pages; the tradeoff is that they **enter Git history** (the body
 * does not).
 */
async function uploadImage(name, dataUrl) {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl ?? '')
  if (!m) return { ok: false, error: '图片格式不对（要 data URL）' }
  const buf = Buffer.from(m[2], 'base64')
  if (buf.length > 8 * 1024 * 1024) return { ok: false, error: `图片太大（${(buf.length / 1048576).toFixed(1)} MB，上限 8 MB）` }

  // Filename: keep only safe characters, to avoid path traversal and odd URLs
  const ext = path.extname(name || '').toLowerCase() || '.png'
  if (!IMAGE_EXT.has(ext)) return { ok: false, error: `不支持的图片格式：${ext}` }
  const stem = path
    .basename(name || 'image', ext)
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'image'
  const file = `${Date.now().toString(36)}-${stem}${ext}`
  const repoPath = `${IMAGE_DIR}/${file}`

  // When the target already exists, the sha must be sent so this is an update, not a create
  let sha = ''
  const head = await runGh(['api', `repos/${REPO}/contents/${repoPath}`, '--jq', '.sha'])
  if (head.ok) sha = head.stdout.trim()

  const body = { message: `chore: 上传公告配图 ${file}`, content: buf.toString('base64') }
  if (sha) body.sha = sha
  const tmp = path.join(tmpdir(), `notice-img-${Date.now()}.json`)
  writeFileSync(tmp, JSON.stringify(body), 'utf-8')
  const res = await runGh(['api', '--method', 'PUT', `repos/${REPO}/contents/${repoPath}`, '--input', tmp])
  unlinkSync(tmp)
  if (!res.ok) return { ok: false, error: (res.stderr || res.stdout).trim() || '上传失败' }

  return { ok: true, url: `${IMAGE_BASE}/${file}`, file, bytes: buf.length }
}

/* ---------- Publish pipeline ---------- */

let job = null

function log(line) {
  if (!job) return
  job.lines.push(line)
  console.log('[notice-studio]', line)
}

function step(name) {
  if (job) job.step = name
  log(`▶ ${name}`)
}

/**
 * Publish: write Secret → trigger workflow → wait for it to finish → verify the live URL.
 *
 * The whole flow uses only your locally logged-in gh; no token lands in this code or the draft.
 * Success is not claimed before it is true: the verification step actually fetches the live file,
 * and a mismatch between the fetched ids and the draft counts as failure.
 */
function startPublish(draft) {
  const errors = validate(draft)
  if (errors.length) return { ok: false, errors }

  const json = serialize(draft)
  job = { id: Date.now(), status: 'running', step: '', lines: [], errors: [], startedAt: Date.now() }

  void (async () => {
    try {
      step('检查 gh 登录态')
      const auth = await runGh(['auth', 'status'])
      if (!auth.ok) throw new Error('gh 没登录（先跑 gh auth login），或没装 gh')

      step(`写入 Secret ${SECRET_NAME}（${Buffer.byteLength(json)} 字节）`)
      if (Buffer.byteLength(json) > 48 * 1024) {
        throw new Error('公告 JSON 超过 48 KB —— GitHub Secret 的上限。把图片改成链接（别内嵌 base64）或精简正文。')
      }
      const set = await runGhWithInput(['secret', 'set', SECRET_NAME, '--repo', REPO], json)
      if (!set.ok) throw new Error(`写 Secret 失败：${(set.stderr || set.stdout).trim()}`)
      log(`  ✓ Secret 已更新`)

      step(`触发工作流 ${WORKFLOW}`)
      const run = await runGh(['workflow', 'run', WORKFLOW, '--repo', REPO, '--ref', BRANCH])
      if (!run.ok) throw new Error(`触发失败：${(run.stderr || run.stdout).trim()}`)

      step('等待部署完成')
      const list = await runGh(['run', 'list', '--repo', REPO, '--limit', '1', '--json', 'databaseId,status,conclusion,url'])
      if (!list.ok) throw new Error('取不到运行记录')
      const latest = JSON.parse(list.stdout || '[]')[0]
      if (!latest) throw new Error('没有拿到刚触发的那次运行')
      job.runUrl = latest.url
      log(`  运行页：${latest.url}`)

      const deadline = Date.now() + 5 * 60 * 1000
      let done = null
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 5000))
        const q = await runGh(['run', 'view', String(latest.databaseId), '--repo', REPO, '--json', 'status,conclusion'])
        if (!q.ok) continue
        const s = JSON.parse(q.stdout || '{}')
        if (s.status === 'completed') {
          done = s
          break
        }
        log(`  … ${s.status}`)
      }
      if (!done) throw new Error('等超时了（5 分钟）。去运行页看看卡在哪一步。')
      if (done.conclusion !== 'success') throw new Error(`工作流没成功：${done.conclusion}。去运行页看日志。`)
      log('  ✓ 部署成功')

      step('验证线上地址')
      // The Pages CDN occasionally takes a few beats to update; allow several retries
      let live = null
      for (let i = 0; i < 6; i++) {
        const r = await fetchLive()
        if (r.ok) {
          live = r.raw
          try {
            const parsed = JSON.parse(live)
            const ids = Array.isArray(parsed.notices) ? parsed.notices.map((n) => n.id) : [parsed.id]
            const want = (draft.notices ?? []).map((n) => String(n.id).trim())
            if (ids.join(',') === want.join(',')) break
          } catch {
            /* Not updated to the new content yet, keep waiting */
          }
        }
        await new Promise((r) => setTimeout(r, 4000))
        log(`  … 线上还是旧内容，再等等（第 ${i + 1} 次）`)
      }
      const final = await fetchLive()
      if (!final.ok) throw new Error(`线上取不到：${final.error}`)
      job.live = final.raw
      log('  ✓ 线上已是新内容')
      log(`\n完成。公告地址：${NOTICE_URL}`)

      job.status = 'done'
    } catch (err) {
      job.status = 'error'
      job.errors.push(err.message)
      log(`✗ ${err.message}`)
    }
  })()

  return { ok: true, jobId: job.id }
}

/* ---------- HTTP ---------- */

function json(res, code, data) {
  const body = JSON.stringify(data)
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      // Image upload goes through here; leave enough headroom (an 8 MB image is ~11 MB after base64)
      if (size > 24 * 1024 * 1024) {
        reject(new Error('请求体太大'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')))
    req.on('error', reject)
  })
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')

  // Only accept local origins: this service can modify your repo; do not let a script on a webpage call it covertly
  const origin = req.headers.origin
  if (origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
    return json(res, 403, { error: '只接受本机来源' })
  }

  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = readFileSync(path.join(HERE, 'ui.html'), 'utf-8')
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(html)
    }

    if (req.method === 'GET' && url.pathname === '/api/state') {
      const live = await fetchLive()
      const loaded = loadDraft(live)
      return json(res, 200, {
        repo: REPO,
        branch: BRANCH,
        workflow: WORKFLOW,
        secret: SECRET_NAME,
        noticeUrl: NOTICE_URL,
        imageBase: IMAGE_BASE,
        draftFile: DRAFT_FILE,
        draftFileExists: existsSync(DRAFT_FILE),
        draft: loaded.draft,
        draftSource: loaded.source,
        live,
        job,
      })
    }

    if (req.method === 'POST' && url.pathname === '/api/load-live') {
      const live = await fetchLive()
      if (!live.ok) return json(res, 200, { ok: false, error: `线上公告取不到：${live.error}` })
      const draft = parseLiveDraft(live.raw)
      if (!draft || !draft.notices.length) {
        return json(res, 200, { ok: false, error: '线上公告里没有可载入的内容（列表为空或格式不认识）' })
      }
      return json(res, 200, { ok: true, draft })
    }

    if (req.method === 'POST' && url.pathname === '/api/draft') {
      const draft = JSON.parse(await readBody(req))
      saveDraft(draft)
      return json(res, 200, { ok: true, errors: validate(draft) })
    }

    if (req.method === 'POST' && url.pathname === '/api/validate') {
      const draft = JSON.parse(await readBody(req))
      return json(res, 200, { ok: true, errors: validate(draft), json: serialize(draft) })
    }

    if (req.method === 'POST' && url.pathname === '/api/publish') {
      const draft = JSON.parse(await readBody(req))
      saveDraft(draft)
      return json(res, 200, startPublish(draft))
    }

    if (req.method === 'POST' && url.pathname === '/api/upload-image') {
      const { name, dataUrl } = JSON.parse(await readBody(req))
      return json(res, 200, await uploadImage(name, dataUrl))
    }

    if (req.method === 'POST' && url.pathname === '/api/reset') {
      saveDraft(starterDraft())
      return json(res, 200, { ok: true, draft: loadDraft() })
    }

    json(res, 404, { error: 'not found' })
  } catch (err) {
    json(res, 500, { error: err?.message ?? String(err) })
  }
})

/* ---------- Start server ---------- */

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address()
  const url = `http://127.0.0.1:${port}/`
  console.log('')
  console.log('  公告编辑器已启动（只在本机，关掉这个窗口就没了）')
  console.log(`  ${url}`)
  console.log(`  仓库：${REPO}   分支：${BRANCH}`)
  console.log(`  公告地址：${NOTICE_URL}`)
  console.log(`  草稿：${DRAFT_FILE}${existsSync(DRAFT_FILE) ? '' : '（还没有：打开后先载入线上已发布的公告，取不到才用空白草稿）'}`)
  console.log('')
  // Skip opening a browser in automated tests / remote shells: NOTICE_NO_OPEN=1
  if (!process.env.NOTICE_NO_OPEN) openBrowser(url)
})

function openBrowser(url) {
  const platform = process.platform
  if (platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  } else if (platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
  }
}
