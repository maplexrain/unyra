# 文档目录

README 只负责介绍项目（它是什么、能做什么、怎么装）。**实现细节、设计取舍与踩过的坑都在这里。**

按你想知道的东西挑一份读：

## 先读这几份

| 文档 | 讲什么 |
| --- | --- |
| [learning.md](learning.md) | 学习是怎么组织的：目标 / 节点 / 大纲、选词与标注、目标级对话 |
| [agent.md](agent.md) | 超级导师：人格、上下文压缩、工具气泡、Agent 设置、用户画像 |
| [role-work-architecture.md](role-work-architecture.md) | 角色层与工作层：内置角色、独立上下文的 work、三通道、交付与迁移 |
| [sandbox-api.md](sandbox-api.md) | 导师唯一那只手：`execute` 工具、path 寻址、全部 api 一览 |
| [data-and-privacy.md](data-and-privacy.md) | 数据存在哪、长什么样、哪些请求会离开这台机器 |

## 界面与文档能力

| 文档 | 讲什么 |
| --- | --- |
| [workspace.md](workspace.md) | 文档区：自由页签、分割、源码 / 预览、暂存区、查找替换、导出、大纲 |
| [content-surface.md](content-surface.md) | 内容渲染显示层与统一侧边工具栏：元素 ↔ 源文区间、标注挂载、分栏选区联动 |
| [rendering.md](rendering.md) | 文档内置围栏：七个围栏与统一水合、设计资源组件、代码块高亮 |
| [plugins.md](plugins.md) | 本地插件：uuid 目录结构、`unyra` 模块、配置页与音视频来源两个注册 API |
| [code-run.md](code-run.md) | 代码块的伪编译与运行：工作流、运行沙箱、产物寻址 |
| [shortcuts-and-voice.md](shortcuts-and-voice.md) | 快捷键改键与语音输入（SenseVoiceSmall，功能性插件） |

## 学习闭环

| 文档 | 讲什么 |
| --- | --- |
| [exam.md](exam.md) | 试卷与考试窗口、作答记录、判分与错题讲解 |

## 工程

| 文档 | 讲什么 |
| --- | --- |
| [architecture.md](architecture.md) | 主进程与渲染层、窗口与原生能力、模块地图、扩展方式 |
| [ai-providers.md](ai-providers.md) | 预设与兼容格式、配置结构、思考程度、Command Code Go 套餐 |
| [performance.md](performance.md) | 怎么录性能日志、怎么把它读成数字、已知的常驻性能负担与实验台 |
| [development.md](development.md) | 开发环境、脚本、测试的分工与约定 |
| [packaging-and-release.md](packaging-and-release.md) | 构建产物、反篡改开关、自动更新与发布流程 |
| [notice.md](notice.md) | 远程公告：JSON 格式、弹 / 不弹的规则、GitHub Actions + Pages 发布流程 |
| [refactor-node-model-v3.md](refactor-node-model-v3.md) | **未执行的计划**：节点数据模型 v3（一个节点一个文件、类型登记表、拓扑归一）——动数据结构前先读它 |
| [redundancy-audit.md](redundancy-audit.md) | 死代码与重复实现的审计结论：已删了什么、哪些块还等着拍板、复核脚本怎么跑 |

## 其他

| 位置 | 是什么 |
| --- | --- |
| [`assets/`](assets/) | 文档里现有图片素材的存放位置 |
| [readme-image-list.md](readme-image-list.md) | README 当前使用的配图清单与裁剪说明 |

> 这些文档里的行号、文件名与代码片段都对应仓库当前状态。改了行为**请顺手改文档**——
> 一份说不准的文档比没有文档更坏。