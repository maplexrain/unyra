<div align="center">
  <img src="docs/assets/logo.png" alt="Unyra Logo" width="130">

  # Unyra

  **本地优先的 AI 探索式学习桌面应用**

  *把一个想弄懂的问题变成目标，用大纲拆成知识节点，让一支智能体团队持续写讲义、出练习、做课堂。*

  <p align="center">
    <a href="https://github.com/maplexrain/unyra/releases"><img src="https://img.shields.io/badge/Release-v0.9.5-crimson?style=flat-square&logo=github" alt="Release"></a>
    <a href="https://github.com/maplexrain/unyra/releases"><img src="https://img.shields.io/badge/Platform-Windows-blue?style=flat-square&logo=windows" alt="Platform"></a>
    <a href="https://www.electronjs.org/"><img src="https://img.shields.io/badge/Electron-45-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron"></a>
    <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=111" alt="React"></a>
    <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript"></a>
    <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite"></a>
    <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/TailwindCSS-4-38B2AC?style=flat-square&logo=tailwindcss&logoColor=white" alt="TailwindCSS"></a>
    <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node-24-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node"></a>
  </p>

  [📥 下载安装包](https://github.com/maplexrain/unyra/releases) · [💬 问题反馈](https://github.com/maplexrain/unyra/issues) · [English](README.md)
</div>

<br />

<p align="center">
  <img src="docs/assets/readme/team-chat.png" alt="Unyra 智能体群聊：导师龟交付《高等数学》学习路线与参考资料，并通过工作流开始第 1 站讲义" width="1100">
</p>

<p align="center">
  <sub>智能体群聊：三位长期成员（导师龟、做题龟、设计龟）围绕同一个目标协作——搭路线、交付讲义与真实参考来源、触发工作流开讲；左侧是群聊与长期成员列表。</sub>
</p>

---

## 它是什么

普通的 AI 聊天把知识留在对话记录里。Unyra 把学习过程落成一套能反复打开、继续生长的本地资料：

- **目标 → 大纲 → 节点 → 文档**。一个目标一份大纲；节点是独立知识点，依赖关系成图，同一概念可以被多个节点复用。
- **AI 直接动笔**。智能体通过唯一的 `execute` 工具，在 Worker 沙箱里调用文档、节点、考试、网页等 API；讲解写进教学文档，而不是只停在聊天气泡。
- **不只读文字**。讲义支持公式、图表、交互组件；还有可播放课堂、视频学习、PDF/网页精读和全屏考试。
- **本地优先**。用户、目标、文档、对话与附件都在本机；模型请求只发给你配置的提供商。

它既能支撑长期系统学习，也能处理“读完这个代码库 / 弄懂这份报错”的一次性任务。

## 从问题到掌握

1. **建目标**。输入想弄懂的问题，导师会起标题、写描述，并判断任务形态：有长期学习意图就长出大纲树；只是读一份材料或查一个报错，就只建根节点导读，不硬造空节点。
2. **长出大纲**。目标大纲是一张可缩放的拓扑图。点节点标题直接打开教学文档；节点底栏管理笔记、试卷和超级文档，也可以请导师继续展开这一支。
3. **读讲义**。每个节点有一份教学文档和任意多份笔记。正文支持 Markdown 与 HTML 混合，公式、图表、函数图像和交互组件都能落在同一页里。
4. **继续深入**。在讲义里选中陌生概念，会弹出三键菜单：
   - `1` **了解**：让导师在正文上写两三句行内释义。
   - `2` **注解**：写下自己的 Markdown 批注。
   - `3` **标记**：把这段文字高亮，再点一次取消。

   想新开一个节点，点正文里 AI 布好的「点击学习」链接。

5. **检验**。出卷后在独立全屏窗口作答，交卷后本地判分，导师再写错题讲解；同一份试卷可以反复考，历次成绩与错题天然成组。

![目标拓扑图：讲义文档与参考资料归纳节点、概念清单相互连接，底栏可添加试卷、开卷考试、超级文档、课堂、文件、视频、网页等节点](docs/assets/readme/outline-canvas.png)

## 智能体团队

对外只有**角色层（role）**说话；**工作层（work）**没有人格，只拿任务、在独立上下文里执行、把交付回传。长任务可以在后台继续跑，关掉 work 页签不会中止。

| 角色 | 负责什么 |
| --- | --- |
| 导师龟 | 主讲与协调：学习目标、讲义、分诊需求，并承担联网调研、浏览器实操、函数图像修复与日程提醒 |
| 做题龟 | 出卷、阅卷与错题讲解，按掌握度和错误历史安排练习 |
| 设计龟 | 视频课堂与超级文档（超级实验室），把知识做成可播放、可交互的课件 |

- **一个目标一份上下文**：同一目标下切节点不换对话，系统提示词也稳定在目标一级，长对话不会因换节点而失去连贯性。
- **群聊与私聊**：可以点名角色，也可以直接发消息由系统自动分派；群聊、私聊和 work 执行过程都能在智能体页面里查看。
- **每个智能体独立配置**：模型、策略、提示词、API 面、工作流、MCP 服务器与 skills 都可以按角色设置。
- **上下文压缩**：长对话按真实用量自动生成交接摘要，未完成事项单独保留；也可以手动压缩。
- **内置工作流**：开讲、生成大纲、出卷、阅卷、了解、超级实验室等由任务触发，不常驻在系统提示词里。

**交付随聊随看**。每次交付把产出的文件与参考来源直接列在消息里，点击就能在对话旁内嵌打开文档阅读，也可以一键放进工作区标签页。

![消息内浏览交付：群聊旁列出本轮交付与参考来源清单，点击直接在消息内展开《高等数学》讲义阅读，右上角可「在标签页打开」](docs/assets/readme/inline-delivery.png)

**用户画像与记忆**。画像记录当前身份、教育程度、专业方向、实践经历与已掌握技能；长期记忆跨目标，工作记忆跟着当前目标，导师据此调整讲解深度和类比方式。

![学习画像：身份、教育程度、专业方向、实践经历与已掌握技能会进入导师的讲解上下文](docs/assets/readme/profile.png)

## 文档与学习材料

### 文档工作台

- **页签按目标归属**。切目标只切换可见页签，切回来时上次开着的文档原样还在；公共页签一直留在栏上。支持自由页签、分屏、源码/预览、暂存区、查找替换、导出和纯净阅读。
- **本地格式**。Markdown / TXT / HTML 直接编辑，DOCX 用内置 Word 版式编辑器打开并写回，EPUB 用内置浏览器看目录、翻页与调字号。
- **讲义渲染**。Markdown、KaTeX 公式、Mermaid 图表、FunctionPlot 函数图像；HTML 工具类由运行时 Tailwind 编译并跟随主题。内置 7 类内容块（函数图、流程图、视频、引用、AI 问答、仿真、组件）和 15 个文档组件，旧的围栏写法继续兼容。
- **代码块**。40 门语言的 TextMate 高亮按需加载；代码块可转译并在隔离沙箱中运行，输出直接挂在代码块下方。
- **导出与分享**。单篇文档可导出 Markdown、单文件 HTML 或 PDF；整个目标可打包为 `.unr`，拖入应用即可导入。

![讲义阅读与划词批注：Mermaid 知识地图、14 色标记色板、「了解 / 注解 / 标记」菜单与行内释义批注同页协作](docs/assets/readme/teaching-doc.png)

### 讲义之外

| 材料 | 能做什么 |
| --- | --- |
| 超级文档 | 自包含的可交互 HTML，在沙箱化 iframe 里运行；适合实验、模拟和可视化 |
| 课堂 | 可生成的连续播放课件，带讲解、字幕、动画、音效与关联资料 |
| 视频 | 选集、字幕轨道与外挂字幕、语义分段、内容总结、随堂笔记；视频来源由插件接入 |
| PDF / 网页 | PDF 矢量阅读、扫描页 OCR、划词标注与解释；内置浏览器多页签、纯净阅读、网页标注、缓存快照与右键生成节点 |

![动画课堂：函数概念卡片分步展开、公式板书与同步字幕，底部可调倍速、字幕与音效](docs/assets/readme/classroom.png)

### 工作区与工具

- **项目节点**可以声明一个真实文件夹的授权；授权后智能体才能读写其中文件。工作区里的项目文件也能作为页签打开。
- **终端页签**接入真实系统 shell（Windows 上是 PowerShell / cmd，其他平台是 bash），支持 Tab 补全、`Ctrl+C` 中断、工作目录跟随和中文编码保护。
- **局域网传文件**：手机扫码直连电脑，把图片和资料送进当前目标，不经过云端。

**外观与语言**。15 套主题（含跟随系统），涵盖纸墨质感、雅致色调与深邃暗色，也支持新建或导入自定义主题；主题配色、全局壁纸、消息卡片、字体与描边、界面语言都可以分开调。快捷键可改，另有可选的 Vim 编辑模式与全局 `:` 命令栏。

![外观设置：跟随系统与 14 套配色主题（纸墨质感、雅致色调、深邃暗色），底部支持新建和导入自定义主题](docs/assets/readme/appearance.png)

**日程与用量**。日程页与提醒；按请求数、token、缓存命中率和总耗时统计模型用量，可按模型、用途和时间筛选。

![用量统计：请求数、token、缓存命中率与按模型/用途分解](docs/assets/readme/usage.png)

## 考试闭环

一份试卷可以有多次考试：题目不复制，历次成绩、作答记录和错题讲解各自保存。

- 开考后进入独立全屏窗口，主窗口被遮罩挡住，防止翻文档；切屏、超时、单题耗时都会被记录。
- 卷面支持单选、多选和判断题；可以在电脑上直接作答，也可以手机扫码或本地上传手写答卷，交卷后一起批阅。
- 交卷时客观题本地严格判分，主观题由导师批阅；随后导师结合历史错题写讲解，并自动打开那一次的试卷副本。
- 放弃考试和删除有历史的试卷都有明确确认，关窗也会先拦下问一句，不会悄悄丢掉已有记录。

![考试窗口：顶部计时、手写答卷入口与已答进度，卷面包含带公式的单选/多选题，底部有翻页与答题卡](docs/assets/readme/exam.png)

## 模型、能力与扩展

- **模型**：默认 DeepSeek 官方；内置 DeepSeek、Kimi、智谱 GLM、阿里云百炼、火山方舟、硅基流动、OpenRouter、OpenAI、Gemini、xAI、Command Code 等十余家。自定义提供商支持 OpenAI / Anthropic / Responses 三种兼容格式，也能接本地 Ollama、vLLM 或内网网关。每个智能体可单独选模型，对话里也能切提供商、模型和思考档位。
- **能力接入**：TTS、STT、OCR 都支持 DeepSeek 官方或本地 OpenAI 兼容服务；TTS 另有系统声音，OCR 另有 Windows 原生识别与 PaddleOCR-VL。PaddleOCR-VL 支持一键安装（约 1.8 GB），识别文字带坐标，可挂回 PDF 原文；语音输入使用配置的 STT，指向本机服务时音频不出本机。
- **插件**：本地插件放在数据目录的 `plugins/{uuid}/`，默认关闭；启用后可注册页面、命令和视频来源（播放流与字幕）。插件是本地代码，只应安装可信来源。
- **智能体扩展**：每位智能体可以配置 MCP 服务器与 skills；skills 按 `SKILL.md` 组织，正文按需读取，不常驻上下文。
- **扩展入口**：新增 AI 提供商、兼容协议、代码语言、文档组件或沙箱 API 时，按源码里的模块约定与注释接入。

![插件与扩展：页面、命令和视频来源插件都可以在本地启用或停用](docs/assets/readme/plugins.png)

## 本地优先与隐私

- Windows 下数据根默认在 `%APPDATA%\unyra`，按用户隔离；设置 → 存储可以换到任意目录。换目录等于换一整套数据，原目录不会被移动或删除。
- 目录名就是标题，节点、对话与配置落成本地 YAML / JSON 文件，节点工作区里则是真实文件；需要干净正文时用导出，而不是去数据目录里拼 Markdown。
- 离开本机的请求只有三类：发给你配置的提供商的模型/能力请求、匿名的 GitHub 更新检查、智能体抓取模型给出的网页地址。API Key 只存在本机。
- 模型请求由主进程转发，只放行“内置预设地址 ∪ 你实际配置过的地址”，白名单外一律 403；它不是开放代理。

## 安装

1. 从 [Releases](https://github.com/maplexrain/unyra/releases) 下载 `Unyra-<版本>-Setup.exe`。当前正式安装包面向 Windows 10/11 x64。
2. 安装并启动，新建或选择一个本机用户。
3. 打开 设置 → 模型 → 提供商与模型，填入所选提供商的 API Key（默认 DeepSeek）；需要语音、朗读或 OCR 时，再到「能力接入」配置。
4. 点「新建目标」，输入想学的问题。

> 安装包未签名，Windows SmartScreen 可能提示“未知发布者”。仓库也保留了 macOS / Linux 打包脚本，但自动更新目前只在 Windows 启用。

## 本地开发

需要 Node.js 24 及以上。桌面端基于 Electron 45、React 19、TypeScript 7、Vite 8 与 Tailwind CSS 4；编辑器与排版使用 CodeMirror 6、KaTeX、Mermaid 和 PDF.js。

```bash
npm install
node node_modules/electron/install.js   # Electron 二进制不随 npm install 下载
npm run dev                             # Vite + Electron，渲染层 HMR，主进程改动自动重启
npm run test                            # 单元测试 + agent / 更新链路探针
npm run lint
npm run build
npm run release:win                     # Windows 安装包
```

国内网络卡在 GitHub 时，可先设置 `ELECTRON_MIRROR`：

```powershell
$env:ELECTRON_MIRROR="https://cdn.npmmirror.com/binaries/electron/"
```

## 代码地图

| 路径 | 作用 |
| --- | --- |
| `src/` | 渲染层：学习状态、智能体界面、文档工作台、AI 客户端、插件运行时 |
| `electron/` | 主进程：窗口与原生能力、AI 代理、存储、更新、考试窗口、局域网服务 |
| `shared/` | 渲染层与主进程共用的 IPC 契约与类型 |
| `server/` | 可选的本地 WebUI 微服务入口（实验性，功能尚未与桌面端对齐） |
| `scripts/` | 开发、构建、发布、测试探针与假模型 |
| `tests/` | Vitest 单元用例 |
| `docs/` | README 配图、插件示例与公告发布模板 |

## 反馈与参与

- Bug、功能建议：[GitHub Issues](https://github.com/maplexrain/unyra/issues)
- 贡献代码或文档前，请先读 [CONTRIBUTING.md](CONTRIBUTING.md)
- 安全问题不要开公开 Issue，走 [SECURITY.md](SECURITY.md) 里的私密报告通道
- 交流群：`851412626`；作者 B 站：[@岚中古桥](https://space.bilibili.com/234503788)

赞助与致谢名单见 [docs/sponsors.md](docs/sponsors.md)。项目使用 [MIT License](LICENSE)。