/**
 * 中文词典分片（structure-tour.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
export default {
  'Create nodes from the bottom bar': '从底部栏创建节点',
  'Summary cards and member ports': '归纳卡与成员接入点',
  'File nodes and knowledge assets': '文件节点与资料沉淀',
  'The bottom-right controls provide zoom, straight/curved edge style toggle, undo, fit to screen, and an Arrangement menu for switching between Layered fold and Dense pack and reflowing the graph. Hover an edge to reveal its upstream/downstream nodes; press A to jump upstream or B to jump downstream. To replay this tour, click the question mark on the far right anytime.': '右下角工具组支持视口缩放、切换直线/曲线连线风格、撤销操作、一键适应全图居中，以及用「排列方式」菜单在分层折叠和纯密铺之间切换并重排。把鼠标停在连线上会显示上下游节点，按 A 跳到上游、按 B 跳到下游；想重温本教学，随时点击最右侧的问号。',
  'Node Universe is the knowledge panorama of your learning goal: documents, directories, files, web pages, videos, summary cards, exams, super docs, and classrooms can all live on this canvas and be freely connected. The tour shows mock data and restores your real space when you exit; press Esc or click "Skip tour" to leave anytime.': '节点宇宙是学习目标的知识全景空间：文档、目录、文件、网页、视频、归纳卡、试卷、超级文档与课堂都能摆在这张画布上并自由连线。教学期间展示的是模拟数据，退出后自动恢复你的真实空间；随时按 Esc 或点击「跳过教学」即可退出。',
  'A new goal starts with a blank universe. The floating bar at the bottom left offers six top-level items — Document, File, Video, Directory, Web page, and Summary node; expanding File also reveals Exam, Super doc, Classroom, Markdown, TXT, Tex, and Word. Drop on empty canvas to create an independent node, or onto a card to connect it as a child. Hover an item to see what it is for, and use the red flag button on the far left to place a location marker anywhere.': '新建目标后，画布默认是一张空白宇宙。左下角的悬浮节点栏横排提供文档、文件、视频、目录、网页、归纳节点六个一级项；展开「文件」还能拖出试卷、超级文档、课堂、Markdown、TXT、Tex、Word 等真实文件。拖到空白处创建独立节点，拖到卡片上建立从属连接；悬停可看每类节点的用途，最左侧的红旗按钮可插在任意位置作为定位标记。',
  'Each card is a learning entity: click its title to open it for reading or editing, drag the card to reposition it, and right-click for a quick menu (set as entry, add a note, rename, delete, and more). Hover an edge to highlight its upstream and downstream nodes; press A to jump upstream or B to jump downstream.': '每张卡片代表一个学习实体：点击标题可打开阅读或编辑；按住卡片可自由拖拽摆位；右键卡片可唤出快捷菜单（设为入口、添加便条、重命名、删除等）。鼠标停在连线上会显示并高亮上下游节点，按 A 跳到上游、按 B 跳到下游。',
  'When a node has many children, a summary card gathers related nodes into one visual group. The diamond on the right of each row is that member\'s own downstream port: dragging from it connects to the member itself, not to the summary card; the diamond turns solid once the member has its own children.': '当一个节点下的子节点较多时，可用归纳卡把同类节点收进来做视觉归纳。每行右侧的菱形是该成员自己的下游接入点：从这里拖线，连的是成员节点本身，归纳卡不接管连接；成员自己还有下级时，菱形会从空心变成实心。',
  'A file node is bound to a real file on disk: a blank card can create Markdown / TXT / TeX / Word directly or pick an existing file, and exams, super docs, and classrooms are hosted as file nodes too. Clicking the title opens preview mode by default; switch to edit when needed. The resolved absolute path appears below the card.': '文件节点绑定磁盘上的真实文件：空卡可以直接创建 Markdown / TXT / TeX / Word，也可以从磁盘选择已有文件；试卷、超级文档、课堂等也以文件节点承载。点击标题默认以预览模式打开，需要修改时再手动切到编辑，卡片下方会显示解析后的绝对路径。',
  'Attach an exam node under a knowledge document to check your progress. Click "Start exam" on the right of the card to open a separate exam window; each attempt creates its own attempt-record file under the exam node (with grading and mistake explanations), while the card only shows the question count and number of attempts.': '试卷节点可挂载在知识点文档下检验学习成果。点击卡片右侧的「开始考试」即可开启独立考试窗口；每次作答都会在试卷节点下生成一份独立的作答记录文件（判分与错题讲解都写在里面），卡面只显示共几题、作答过几次。',
  'A super doc can embed rich interactive HTML/JS experiments and sandboxed simulations (such as network protocol timelines or algorithm walkthroughs). Connect it under a document to turn abstract theory into hands-on experiments; open it to switch to the source view and edit HTML.': '超级文档支持嵌入富交互式 HTML/JS 实验与沙盒仿真（如网络协议时序模拟、算法动态演练）。连线挂载在文档下，让抽象理论变成可动手操作的具象实验；打开后也可以切到源码视图编辑 HTML。',
  'A video node supports episode selection and timestamped notes. Drag a Video card from the bottom bar and enter a video URL or BV number to bind it; once confirmed the card shows video info, and you can attach documents and notes underneath to go deeper.': '视频节点支持选集联动与分段笔记。在底部节点栏拖入「视频」卡，填入视频链接或 BV 号即可绑定；确认后卡面显示视频信息，还可以在它下面继续挂载文档与笔记展开学习。',

  // Tour mock canvas data
  'Computer Networks Core Guide': '计算机网络核心导学',
  '1,420 words': '1,420 字',
  'This course covers the core protocol stack from the physical layer to the application layer, focusing on the TCP/IP handshake, recursive DNS resolution, and the evolution of HTTP/3.': '本课程涵盖从物理层到应用层的核心协议体系，重点掌握 TCP/IP 握手、DNS 递归解析与 HTTP/3 演进历程。',
  'Transport Layer Essentials': '传输层核心知识',
  '3 embedded nodes': '3 个内嵌节点',
  'TCP Three-Way Handshake and State Transitions': 'TCP 三次握手与状态流转',
  'Sliding Window and Congestion Control': '滑动窗口与拥塞控制算法',
  'sliding-window-notes.md': '滑动窗口笔记.md',
  'UDP and QUIC / HTTP3 Features': 'UDP 协议与 QUIC / HTTP3 特性',
  '2,890 words': '2,890 字',
  'A full sequence analysis of SYN, SYN+ACK, and ACK, plus the state machines of server and client across every stage.': 'SYN 发起、SYN+ACK 确认与 ACK 回复的完整时序分析，以及服务端与客户端在各阶段的状态转换机。',
  'TCP Topic Quiz': 'TCP 专项随堂测验',
  '10 questions · 1 attempt': '10 道题 · 已答 1 次',
  'Graded · 95 pts': '已判分 · 95 分',
  'TCP Handshake Interactive Simulation': 'TCP 握手时序交互仿真',
  'Rich interactive lab · 1,560 chars': '富交互仿真实验 · 1,560 字符',
  'Three-Way Handshake Interview Essentials': '三次握手常见面试必背',
  'handshake-interview-notes.md': '三次握手面试笔记.md',
  'Network Protocols Animated Walkthrough': '网络协议动画全解实况',
  '18 episodes · P1–P6': '共 18 讲 · P1~P6',
} satisfies Record<string, string>