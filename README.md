<div align="center">
  <img src="docs/assets/logo.png" alt="Unyra Logo" width="130">

  # Unyra

  **A local-first AI desktop app for exploratory learning**

  *Turn a question you want to understand into a goal, break it into knowledge nodes with an outline, and let a team of agents write lessons, create exercises, and build classes.*

  <p align="center">
    <a href="https://github.com/maplexrain/unyra/releases"><img src="https://img.shields.io/badge/Release-v0.9.4-crimson?style=flat-square&logo=github" alt="Release"></a>
    <a href="https://github.com/maplexrain/unyra/releases"><img src="https://img.shields.io/badge/Platform-Windows-blue?style=flat-square&logo=windows" alt="Platform"></a>
    <a href="https://www.electronjs.org/"><img src="https://img.shields.io/badge/Electron-45-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron"></a>
    <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=111" alt="React"></a>
    <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript"></a>
    <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite"></a>
    <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/TailwindCSS-4-38B2AC?style=flat-square&logo=tailwindcss&logoColor=white" alt="TailwindCSS"></a>
    <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node-24-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node"></a>
  </p>

  [📥 Download](https://github.com/maplexrain/unyra/releases) · [💬 Issues](https://github.com/maplexrain/unyra/issues) · [简体中文](README.zh-CN.md)
</div>

<br />

<p align="center">
  <img src="docs/assets/readme/team-chat.png" alt="Unyra agent group chat: Tutor Turtle delivers a Calculus roadmap with reference sources and starts lesson 1 through a workflow" width="1100">
</p>

<p align="center">
  <sub>Agent group chat: three long-term roles (Tutor Turtle, Quiz Turtle, Design Turtle) share one goal — planning routes, delivering lessons with real reference sources, and triggering lessons on request; the member list stays on the left.</sub>
</p>

---

## What it is

Ordinary AI chat leaves knowledge in a conversation log. Unyra turns studying into a set of local materials you can reopen and keep growing:

- **Goal → outline → nodes → documents**. One outline per goal; nodes are independent knowledge units whose dependencies form a graph, so one concept can be reused by multiple nodes.
- **AI writes directly**. Agents use the single `execute` tool to call document, node, exam, web, and other APIs inside a Worker sandbox; explanations land in teaching documents instead of stopping at chat bubbles.
- **More than text**. Lessons support formulas, charts, and interactive components; there are also playable classrooms, video learning, close reading of PDFs and web pages, and fullscreen exams.
- **Local-first**. Users, goals, documents, conversations, and attachments live on your machine; model requests go only to the provider you configure.

It works both for long-term systematic study and for one-off tasks such as “read this codebase” or “explain this error.”

## From question to mastery

1. **Create a goal**. Enter the question you want to understand. The tutor titles and describes it and picks the right shape: long-term learning intent grows an outline tree, while reading one material or fixing an error gets a root-node guide without empty filler nodes.
2. **Grow the outline**. The goal outline is a zoomable topology map. Click a node title to open its teaching document; the node footer manages notes, exams, and super documents, or you can ask the tutor to expand that branch.
3. **Read the lesson**. Every node has one teaching document and any number of notes. Markdown and HTML mix in one document, with formulas, charts, function plots, and interactive components on the same page.
4. **Go deeper**. Select an unfamiliar term in a lesson to open a three-key menu:
   - `1` **Understand**: have the tutor write a two- or three-sentence inline explanation on the text.
   - `2` **Annotate**: add your own Markdown annotation.
   - `3` **Mark**: highlight the passage; click again to clear.
   Click an AI-placed “Learn this” link in the text to create a new node.
5. **Test yourself**. Start an exam in a separate fullscreen window. Objective questions are graded locally on submission, and the tutor writes mistake explanations; the same exam can be retaken, with attempts and mistakes naturally grouped.

![Goal topology map: lesson documents linked to reference-material nodes and concept lists, with exams, open-book exams, super documents, classrooms, files, videos, and web pages on the bottom bar](docs/assets/readme/outline-canvas.png)

## The agent team

Only the **role layer** talks to you; the **work layer** has no persona, receives only a task, executes in its own context, and returns a delivery. Long tasks can keep running in the background; closing a work tab does not stop them.

| Role | Responsibility |
| --- | --- |
| Tutor Turtle | Lead instructor and coordinator: learning goals, lessons, request triage, web research, browser operation, function-plot repair, and schedule reminders |
| Quiz Turtle | Exam authoring, grading, and mistake explanations; schedules practice based on mastery and error history |
| Design Turtle | Video classrooms and super documents (super labs), turning knowledge into playable and interactive courseware |

- **One context per goal**: switching nodes under one goal does not switch conversations, and the system prompt stays stable at goal level so long conversations remain coherent.
- **Group chat and private chat**: mention a role or send directly for automatic routing; group chats, private chats, and work runs are all visible in the agent view.
- **Independent configuration per agent**: model, strategy, prompts, API surface, workflows, MCP servers, and skills can be configured per role.
- **Context compaction**: long conversations automatically produce a handoff summary by real usage while open items are kept separately; manual compaction is also available.
- **Built-in workflows**: teaching, outlining, exam authoring, grading, explanation, super lab, and more are triggered by tasks instead of sitting permanently in the system prompt.

**Deliveries read right in chat**. Each delivery lists the files produced and the reference sources behind them. Click one to read the document inline beside the conversation — or open it in a workspace tab.

![Reading deliveries inline: the delivery and source lists beside the group chat while the Calculus lesson opens right in the message view, with an open-in-tab button](docs/assets/readme/inline-delivery.png)

**User profile and memory**. The profile records current role, education, field, experience, and existing skills; long-term memory spans goals while working memory follows the current goal, helping the tutor tune depth and analogies.

![Learning profile: role, education, field, experience, and existing skills feed the tutor's explanation context](docs/assets/readme/profile.png)

## Documents and learning materials

### Document workspace

- **Tabs belong to goals**. Switching goals only switches visible tabs, and switching back restores the documents that were open; shared tabs stay on the bar. Supports free tabs, split view, source/preview, staging area, find/replace, export, and clean reading.
- **Local formats**. Edit Markdown / TXT / HTML directly, open DOCX in the built-in Word-layout editor and write it back, and read EPUB in the built-in browser with table of contents, page turns, and font sizing.
- **Lesson rendering**. Markdown, KaTeX formulas, Mermaid charts, and FunctionPlot graphs; Tailwind utility classes in HTML are compiled by the runtime and follow the theme. Seven built-in content blocks (function plots, flowcharts, videos, quotes, AI Q&A, simulations, components) and 15 document components, with legacy fence syntax still supported.
- **Code blocks**. TextMate highlighting for 40 languages loads on demand; code blocks can be transpiled and run in an isolated sandbox with output shown below the block.
- **Export and share**. Export one document as Markdown, single-file HTML, or PDF; package a whole goal as `.unr` and drag it back into the app to import.

![Lesson reading and selection tools: Mermaid knowledge map, 14 highlight colors, the Understand / Annotate / Mark menu, and an inline meaning tip](docs/assets/readme/teaching-doc.png)

### Beyond documents

| Material | What it does |
| --- | --- |
| Super document | Self-contained interactive HTML running in a sandboxed iframe; suited to experiments, simulations, and visualizations |
| Classroom | Generated, continuously playable courseware with narration, subtitles, animations, sound effects, and related materials |
| Video | Playlists, subtitle tracks and external subtitles, semantic segmentation, summaries, notes; video sources are supplied by plugins |
| PDF / Web | Vector PDF reading, OCR for scanned pages, word selection annotations and explanations; built-in browser with multiple tabs, clean reading, page annotations, cached snapshots, and right-click node creation |

![Animated classroom: step-by-step concept cards and formula board with live subtitles, playback speed, subtitle, and sound controls](docs/assets/readme/classroom.png)

### Workspace and tools

- **Project nodes** can request access to a real folder; once granted, agents can read and write files there, and project files can open as tabs in the workspace.
- **Terminal tab** connects to the real system shell (PowerShell / cmd on Windows, bash on other platforms) with tab completion, `Ctrl+C`, working-directory tracking, and Chinese encoding protection.
- **LAN file transfer**: scan a QR code on your phone to send images and materials directly to the current goal without the cloud.

**Appearance and language**. Fifteen themes (including follow system) across paper tones, soft tints, and dark palettes, plus custom themes you can create or import. Theme colors, global wallpaper, message cards, fonts and borders, and interface language are adjustable separately. Shortcuts are remappable, with an optional Vim editing mode and a global `:` command bar.

![Appearance settings: 15 theme options across paper, pastel, and dark palettes, with custom theme creation and import](docs/assets/readme/appearance.png)

**Schedule and usage**. Schedule pages and reminders; model usage by request count, tokens, cache hit rate, and total elapsed time, filterable by model, purpose, and time.

![Usage statistics: requests, tokens, cache hit rate, and breakdown by model/purpose](docs/assets/readme/usage.png)

## Exam loop

One exam can have multiple attempts: questions are not copied, while attempts, answers, and mistake explanations are stored separately.

- Starting an exam opens a separate fullscreen window while the main window is masked to prevent looking at documents; tab switches, overtime, and per-question time are recorded.
- Questions include single choice, multiple choice, and true/false; answer on the computer or upload a handwritten answer sheet via QR code or local upload for grading together.
- Objective questions are strictly graded locally on submission, while subjective questions are graded by the tutor; the tutor then writes explanations using past mistakes and opens that attempt's copy automatically.
- Abandoning an exam or deleting one with history requires explicit confirmation, and closing the window asks first so records are never silently lost.

![Exam window: timer, handwritten-sheet upload entry and answer progress on top, single- and multiple-choice questions with formulas, and an answer card below](docs/assets/readme/exam.png)

## Models, capabilities, and extensions

- **Models**: DeepSeek is the default; built-in providers include DeepSeek, Kimi, Zhipu GLM, Alibaba Cloud Bailian, Volcano Ark, SiliconFlow, OpenRouter, OpenAI, Gemini, xAI, Command Code, and more. Custom providers support OpenAI / Anthropic / Responses compatible formats and local Ollama, vLLM, or intranet gateways. Each agent can pick its own model, and chats can switch provider, model, and reasoning level on the fly.
- **Capabilities**: TTS, STT, and OCR support DeepSeek official or local OpenAI-compatible services; TTS also supports system voices, and OCR also supports Windows native recognition and PaddleOCR-VL. PaddleOCR-VL installs in one click (about 1.8 GB) and returns text with coordinates that map back to the PDF; speech input uses the configured STT and stays on-device when pointed at a local service.
- **Plugins**: local plugins live in `plugins/{uuid}/` under the data directory and are off by default; when enabled they can register pages, commands, and video sources (streams and subtitles). Plugins are local code—install only from trusted sources.
- **Agent extensions**: every agent can configure MCP servers and skills; skills are organized as `SKILL.md` and loaded on demand instead of occupying context permanently.
- **Extension points**: new AI providers, compatible protocols, code languages, document components, and sandbox APIs follow the module conventions and comments in the source tree.

![Plugins and extensions: page, command, and video-source plugins can be enabled or disabled locally](docs/assets/readme/plugins.png)

## Local-first and privacy

- On Windows the data root defaults to `%APPDATA%\unyra`, isolated per user; Settings → Storage can move it to any directory. Changing directories switches the whole dataset; the old directory is not moved or deleted.
- Directory names are titles; nodes, conversations, and configuration are stored as local YAML / JSON files, and node workspaces hold real files. Use export when you need clean content rather than assembling Markdown from the data directory.
- Only three kinds of requests leave the machine: model/capability requests to your configured providers, anonymous GitHub update checks, and web fetches for URLs produced by the model. API keys stay on the machine.
- Model requests are proxied by the main process and allow only the built-in preset addresses plus addresses you actually configured; everything else gets 403. It is not an open proxy.

## Installation

1. Download `Unyra-<version>-Setup.exe` from [Releases](https://github.com/maplexrain/unyra/releases). Current installers target Windows 10/11 x64.
2. Install and launch, then create or pick a local user.
3. Open Settings → Models → Providers & Models and enter an API key for your provider (DeepSeek by default); configure speech, TTS, or OCR under Capabilities if needed.
4. Click “New Goal” and enter the question you want to learn.

> Installers are unsigned, so Windows SmartScreen may warn about an unknown publisher. Packaging scripts for macOS / Linux are kept in the repo, but auto-update is currently Windows-only.

## Local development

Requires Node.js 24 or newer. The desktop app uses Electron 45, React 19, TypeScript 7, Vite 8, and Tailwind CSS 4; editing and typesetting use CodeMirror 6, KaTeX, Mermaid, and PDF.js.

```bash
npm install
node node_modules/electron/install.js   # Electron binaries are not downloaded by npm install
npm run dev                             # Vite + Electron with renderer HMR and main-process restart
npm run test                            # unit tests + agent / update pipeline probes
npm run lint
npm run build
npm run release:win                     # Windows installer
```

If GitHub is slow, set `ELECTRON_MIRROR` first:

```powershell
$env:ELECTRON_MIRROR="https://cdn.npmmirror.com/binaries/electron/"
```

## Code map

| Path | Purpose |
| --- | --- |
| `src/` | Renderer: learning state, agent UI, document workspace, AI client, plugin runtime |
| `electron/` | Main process: windows and native capabilities, AI proxy, storage, updates, exam window, LAN service |
| `shared/` | IPC contracts and types shared by renderer and main process |
| `server/` | Optional local WebUI microservice entry (experimental, not yet at desktop parity) |
| `scripts/` | Development, build, release, test probes, and fake model |
| `tests/` | Vitest unit tests |
| `docs/` | README assets, plugin example, and notice-repo template |

## Feedback and contributing

- Bugs and feature requests: [GitHub Issues](https://github.com/maplexrain/unyra/issues)
- Before contributing code or docs, read [CONTRIBUTING.md](CONTRIBUTING.md)
- For security issues, do not open a public issue; use the private channel in [SECURITY.md](SECURITY.md)
- Community group: `851412626`; author on Bilibili: [@岚中古桥](https://space.bilibili.com/234503788)

Sponsors and acknowledgements are listed in [docs/sponsors.md](docs/sponsors.md). This project is under the [MIT License](LICENSE).