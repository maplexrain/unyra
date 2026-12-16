/**
 * Fake OpenAI-compatible model: runs the full "model → execute → sandbox → result" chain
 * for real, without spending money or hitting the network.
 *
 * Why this exists: the most fragile layers of this chain are the invisible ones — what tool
 * return values look like, what the model actually sees on failure, and whether a sandbox api
 * was registered at all. These only surface on a real request, while "running a real model"
 * is slow and costly, so the check tends to be skipped. Same idea as serve-updates.mjs: swap
 * external dependencies for local implementations written against the real protocol, so the
 * acceptance check becomes a command that can be run any time.
 *
 * Usage (three steps):
 *   1. Write a script file that default-exports an array; each entry is either
 *        { tool: { description, body } }   → one execute tool call (body is the JS to run)
 *        { text: '……' }                   → one text reply, ending the round
 *      One entry is consumed per request; if the script mtime changes, progress resets
 *      (edit the script and it reruns from the start).
 *   2. node scripts/serve-fake-model.mjs --script <script.mjs> [--port 8799] [--log log.jsonl]
 *   3. Add a "Custom · OpenAI-compatible" provider in settings, set the base URL to
 *      http://127.0.0.1:8799/v1, pick any model name (/models returns fake-model), then chat.
 *
 * Every request appends "the last tool result the model saw this round" to the log — that is
 * the acceptance evidence: what tool return values look like is far clearer in the log than
 * in the UI.
 *
 * It only replays the protocol: it does not parse messages or pick a tool; it replies with
 * whatever the script says.
 */
import { createServer } from 'node:http'
import { statSync, appendFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const port = Number(arg('--port', '8799'))
const scriptPath = arg('--script', 'steps.mjs')
const logPath = arg('--log', 'node_modules/.tmp/fake-model.jsonl')

let lastMtime = 0
let step = 0
const steps = async () => {
  const mtime = statSync(scriptPath).mtimeMs
  if (mtime !== lastMtime) {
    lastMtime = mtime
    step = 0
  }
  const mod = await import(pathToFileURL(scriptPath).href + '?v=' + mtime)
  return Array.isArray(mod.default) ? mod.default : []
}

const json = (res, code, value) => {
  const body = JSON.stringify(value)
  res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) })
  res.end(body)
}

const send = (res, obj) => res.write('data: ' + JSON.stringify(obj) + '\n\n')

createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const url = new URL(req.url, 'http://127.0.0.1')

  if (url.pathname.endsWith('/models')) {
    json(res, 200, { object: 'list', data: [{ id: 'fake-model', object: 'model' }] })
    return
  }
  if (!url.pathname.endsWith('/chat/completions')) {
    json(res, 404, { error: { message: '没有这个端点：' + url.pathname } })
    return
  }

  let body = {}
  try { body = JSON.parse(raw) } catch {}
  const messages = Array.isArray(body.messages) ? body.messages : []
  const lastTool = [...messages].reverse().find((m) => m && m.role === 'tool')
  const list = await steps()
  const now = list[step] ?? { text: '（脚本已经用完了，第 ' + (step + 1) + ' 次请求没有对应的步骤）' }
  step++

  appendFileSync(
    logPath,
    JSON.stringify({
      n: step,
      model: body.model,
      toolResult: lastTool ? String(lastTool.content) : null,
      reply: now.tool ? { tool: now.tool.description } : { text: now.text },
    }) + '\n',
  )

  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' })
  const base = { id: 'fake-' + step, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'fake-model' }
  send(res, { ...base, choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] })
  if (now.tool) {
    send(res, {
      ...base,
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              {
                index: 0,
                id: 'call_' + step,
                type: 'function',
                function: { name: 'execute', arguments: JSON.stringify({ description: now.tool.description ?? '', body: now.tool.body ?? '' }) },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    })
    send(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })
  } else {
    for (const piece of String(now.text ?? '').match(/[\s\S]{1,24}/g) ?? []) {
      send(res, { ...base, choices: [{ index: 0, delta: { content: piece }, finish_reason: null }] })
    }
    send(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
  }
  send(res, { ...base, choices: [], usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 } })
  res.write('data: [DONE]\n\n')
  res.end()
}).listen(port, '127.0.0.1', () => {
  writeFileSync(logPath, '')
  console.log('假模型就绪：http://127.0.0.1:' + port + '/v1（把提供商的接口地址填成它）')
  console.log('剧本：' + scriptPath + '　日志：' + logPath)
})