---
id: "superdoc"
label: "Super document"
extensions: [".sdoc.html"]
summary: "Super document (.sdoc.html): single-file interactive HTML whose script can call the agent execute API (high privilege); different from ordinary .html."
agent: "designer"
---

## Schema

File name must be <name>.sdoc.html (ordinary web pages are .html; the two are not interchangeable).
Content must be a complete HTML document and declare in <head>:
<meta name="unyra-viewer" content="superdoc">

Otherwise the structure is free, but it must satisfy the super lab landing contract:
- <style> inline styles; html / body / main container backgrounds use host tokens var(--color-paper) / var(--color-sunken) / var(--color-card); every color — text, borders, fills, strokes, shadows, gradients, SVG/canvas — must derive from host theme variables (--color-paper / --color-card / --color-sunken / --color-ink / --color-line / --color-seal / --color-ok / --color-warn, etc.) via var() or color-mix(); never hard-code hex/rgb/rgba/hsl/named colors (including #fff / white / light gray)
- <script> inline script; do not depend on external CDNs, file:// or local absolute paths; must work offline
- Interactive elements use plain DOM + addEventListener; complex calculation functions: api.method.create first, then api.method.call
- Design visuals for 16:9 or adaptive containers; avoid fixed 1920px; body text in the document language
- Formulas use static HTML / pre-rendered text; do not depend on external KaTeX

## Guide

{{workflow:superlab}}

- A super document is a single-file interactive experiment: styles, scripts, and data all inline; it must be playable when opened offline.

- Permission boundary: super document scripts share the execute channel with the agent (api.node / api.files / api.process etc. all callable), so writing, modifying other nodes, and running processes are all possible. Therefore: implement only what the user explicitly asks for; never silently rewrite other nodes or files; for irreversible actions such as deletion, overwriting, or running external commands, first ask the user to confirm in the page.

- Ordinary .html has no such channel and no unyra-viewer marker; if you need interactivity create a super document — do not stuff scripts into .html and pretend it is a super document.

- Prefer static HTML / inline SVG for formulas and diagrams; do not depend on external CDNs.

## Example

<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="unyra-viewer" content="superdoc">
<title>Limit experiment</title>
<style>
  html,body{margin:0;background:var(--color-paper);color:var(--color-ink);font-family:var(--font-sans,system-ui)}
  main{min-height:100vh;display:grid;place-items:center;padding:24px}
  .stage{width:min(92vw,960px);aspect-ratio:16/9;border-radius:20px;border:1px solid var(--color-line);background:var(--color-card);padding:32px}
</style>
</head>
<body>
<main class="stage">
  <h1>Drag to explore the limit</h1>
  <input id="x" type="range" min="0.01" max="2" step="0.01" value="1">
  <output id="y"></output>
</main>
<script>
  const x=document.querySelector('#x'), y=document.querySelector('#y')
  const draw=()=>{ y.textContent = Math.sin(x.value)/x.value }
  x.addEventListener('input', draw); draw()
</script>
</body>
</html>

## Validator

Extension .sdoc.html; complete html / head / body; unyra-viewer=superdoc marker; non-empty title; body visible chars > 0
