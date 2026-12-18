<p align="center">
  <a href="../README.md">English</a> · <strong>简体中文</strong> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a> · <a href="README.ar.md">العربية</a> · <a href="README.hi.md">हिन्दी</a> · <a href="README.pt.md">Português</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ja.md">日本語</a>
</p>

<p align="center"><sub>本译文可能滞后于英文版 README。</sub></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/brand/xuemint-lockup-white-1200.png" />
    <img alt="Xuemint Studio" src="../assets/brand/xuemint-lockup-black-1200.png" width="560" />
  </picture>
</p>

<p align="center"><strong>一款以 AI 智能体为核心、真正能剪辑的视频编辑器。</strong><br/>
输入一句话。看着时间线自己搭起来。导演始终是你。</p>

<p align="center">
  <a href="https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest"><img src="https://img.shields.io/github/v/release/Rehan-nawroz/Xuemint-Studio?label=%E4%B8%8B%E8%BD%BD&color=D6336C" alt="下载最新版本" /></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-EULA-blue" alt="许可证：EULA" /></a>
  <img src="https://img.shields.io/badge/tests-1005_passing-brightgreen" alt="测试：1005 项通过" />
  <img src="https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white" alt="Electron 44" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.9" />
  <img src="https://img.shields.io/badge/Node-%E2%89%A522-339933?logo=node.js&logoColor=white" alt="Node 22 或更高版本" />
  <img src="https://img.shields.io/badge/pnpm-9-F69220?logo=pnpm&logoColor=white" alt="pnpm 9" />
  <img src="https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white" alt="平台：Windows" />
</p>

<p align="center">
  <img src="../assets/readme/xuemint-promo.gif" alt="18 秒 Xuemint Studio 宣传片：输入一句话，时间线自己搭起来，实时剪辑，由智能体渲染的宣传片，数据，以及片尾卡" width="100%" />
</p>

<p align="center"><sub><strong>18 秒宣传片</strong> — 每一帧都截取自 Xuemint Studio，或由 Xuemint 自己的动效管线渲染。</sub></p>

---

Xuemint Studio 是一款桌面视频编辑器 —— 时间线、实时预览、轨道、特效、滤镜、字幕，以及能导出成片的真正渲染器 —— 在这里**每一个剪辑动作同时也都是 AI 智能体可以调用的工具**。智能体不会在屏幕上乱点。它会规划剪辑、摆放片段、给画面调色、加上标题并完成渲染，全程通过一套干净、带修订校验的操作来完成，并且每一步都可以自行验证。

它完全在你的电脑上运行：你的密钥、你的素材、你的影片 —— 支持十种语言（包括从右到左的阿拉伯语），并使用你自己选择的项目文件夹。

## 目录

- [为什么我们要做它](#为什么我们要做它)
- [你能做什么](#你能做什么)
- [截图](#截图)
- [工作原理](#工作原理)
- [智能体的工具](#智能体的工具)
- [连接外部智能体（MCP）](#连接外部智能体mcp)
- [自带密钥](#自带密钥)
- [技术栈](#技术栈)
- [仓库结构](#仓库结构)
- [快速上手](#快速上手)
- [渲染与导出](#渲染与导出)
- [质量与测试](#质量与测试)
- [演示](#演示)
- [贡献](#贡献)
- [许可证](#许可证)
- [致谢](#致谢)

## 为什么我们要做它

今天随便打开一个剪辑时间线，你看到的都差不多：有人一帧一帧地拖片段、找节拍、凭眼睛调色。视频剪辑很强大，但它缓慢、手动、昂贵，而且一旦你想要一部打磨好的成片，就会难上加难。

所以我们围绕智能体重新设计了这一流程。它不是玩具，也不是套壳：这是一个真正能工作的编辑器，由智能体负责剪辑，而导演始终是你。输入一句话，得到一部成片 —— 智能体走的每一步都看得见、经过修订校验、可以撤销。

这就是 Xuemint Studio 给出的答案：把一件缓慢、手动且昂贵的事，真正交给智能体去做。

## 你能做什么

- **真正地剪辑。** 多轨时间线、实时预览、片段裁剪/分割/滑移、转场、淡入淡出、关键帧运动、文字图层、字幕，以及完整的检查器。
- **自己选择影片的存放位置。** 在安装时、首次启动时，或之后在**设置 → 项目文件夹**中选择项目文件夹。每部新影片都会在其中拥有自己的文件夹 —— 素材、编辑、渲染和动效工作区都放在一起 —— 这样智能体始终只在一个地方工作，你也始终清楚所有东西在哪里。
- **在聊天中指挥智能体。** 内置的 **Xuemint Editor** 角色就在聊天面板里：流式回复、带有面向人阅读的标签的工具步骤、实时的"它现在在做什么"状态、对风险操作的审批，以及如实汇报改了什么。输入框 `+` 菜单里的技能会加入整套制作流程 —— 最值得一提的是 **集成宣传片** —— 智能体还可以通过你的模型服务商录制旁白和生成图片。
- **让外部智能体来驱动。** 一流的 MCP 服务器（stdio 与 Streamable HTTP，33 个工具）把同样的操作开放给任何支持 MCP 的智能体宿主。
- **在画布上规划。** 一块节点画板，用来放笔记、分镜、图片提示词、台词、链接和媒体 —— 支持连线、就地编辑和拖拽附加。智能体同样可以读写这块画板。
- **使用创意目录。** 文字样式、贴纸、画面特效、电影调色、字幕样式和整片模板 —— 面板里的目录和智能体 `preset_apply` 工具使用的是同一份，所以永远不会跑偏。
- **自带密钥。** 即插即用的预设：OpenAI、Anthropic、Google Gemini、Groq、OpenRouter、Mistral、DeepSeek、xAI、Together、Fireworks、Cerebras，或任何兼容 OpenAI / Anthropic 的自定义端点。密钥只保存在本地。
- **渲染与导出。** 真正的 FFmpeg 管线，导出成片 MP4（支持响度目标和画幅预设）、封面静帧和附属字幕文件（sidecar）。
- **制作动态图形。** Remotion 合成存放在项目内部。智能体可以调研产品网站或本地软件文件夹、写分镜与镜头表、搭建动态排版场景、暂存品牌素材、合成与画面逐帧同步的配乐、渲染静帧或影片，并检查结果是否有空白帧、响度和真峰值余量 —— 完成后片段像任何其他素材一样进入时间线。
- **扩展它。** 带权限的插件系统：目录、固定到某个提交的 GitHub 安装，以及逐插件的访问权限审查。本地智能体还可以通过 Agent Client Protocol（ACP）加入评审室。
- **按你的方式工作。** 深色与浅色主题、十种语言（包括从右到左的阿拉伯语）、全流程键盘快捷键、云盘与素材库导入、自动更新的构建版本，以及一套说同样操作的 CLI。

## 截图

### 智能体实时剪辑

在聊天面板里输入一条提示；智能体会在节拍上铺好五个镜头、调成冷色调、放上标题卡、在落叶松画面上方叠加下三分之一字幕条，并把背景音乐轨裁剪到与画面对齐。下面的时间线就是这一轮对话的结果。

![Xuemint Editor 智能体在聊天面板中完成一次剪辑](../assets/screenshots/chat-agent.png)

### 用来规划的画布

笔记、分镜、图片提示词和媒体都放在节点画板上 —— 智能体（或你）在开剪之前思考的地方。双击就地编辑；把媒体直接拖到卡片上。

![Canvas 画板上由连线连接的镜头、笔记和图片节点](../assets/screenshots/canvas.png)

### 创意目录，而不是迷宫般的设置

调色、特效、文字样式、贴纸、字幕和模板都带实时预览 —— 在面板里一键即用，对智能体是一次调用。

![Filters 面板展示带预览的调色预设](../assets/screenshots/filters.png)

### 你的密钥，你的模型

选一个服务，粘贴密钥，完成 —— 端点和合理的初始模型已经帮你填好。服务商位于重新设计的设置中独立的一节里，每个已保存的服务商一张卡片；模型列表从服务商实时获取，聊天在每一轮都会带上你选的服务商和模型。

![重新设计的设置界面，显示两张已保存的服务商卡片](../assets/screenshots/settings-providers.png)

### 影片的家

<p>
  <img src="../assets/screenshots/home.png" alt="深色主题下的项目库" width="49%" />
  <img src="../assets/screenshots/home-light.png" alt="浅色主题下的项目库" width="49%" />
</p>

## 工作原理

核心规则：**每一次更改都经过同一个操作层**，无论它来自界面、聊天、MCP 还是 CLI。操作层是唯一负责校验输入、检查修订、写入撤销日志并通知界面的地方。每个入口都只是它之上的薄适配器。

```
                     +-----------------------------+
 External agents     |  MCP server (stdio / HTTP)  |
 (any MCP client)    +--------------+--------------+
                                    |
 In-app chat ------> Agent loop ----+----> Operation layer (typed ops, revisions, undo log)
 (BYO key)                          |            |
                                    |            v
 Editor UI (React) <--- state sync -+      Project store (JSON timeline + assets)
        |                                        |
        v                                        v
 Live preview (Chromium)              Render pipeline: FFmpeg filtergraph -> H.264 MP4
```

- **类型化操作。** 每个编辑动作（`clip.add`、`clip.trim`、`clip.update`、`track.add`、`project.render` 等）只用 Zod 模式定义一次。片段用稳定的 id 定位，绝不依赖数组位置。
- **带修订校验的批处理。** 每个项目都带修订号。智能体的批次会声明它基于哪个修订；过期的写入要么按 id 重放，要么被以清晰的错误拒绝，这样人和智能体可以同时编辑同一部影片。
- **诚实的历史记录。** 每个已应用的操作都会连同作者（`user`、`agent:<name>` 或 `chat`）写进撤销日志 —— 撤销、历史和审计轨迹全都免费获得。
- **一份定义，三个界面。** MCP 工具、应用内模型工具和 CLI 命令都由同一份操作注册表生成，所以它们不会彼此跑偏。
- **独立的画布修订。** 规划画板有自己的修订链，画布上的编辑永远不会破坏影片的修订链。
- **每部影片一个文件夹。** 项目根目录（在安装时、首次启动时或在设置中选择 —— 它自己的 `.xuemint/` 保存你的服务商和密钥）把每部影片放在各自的文件夹里：`project.json`、`assets/`、`out/` 渲染结果，以及 `.xuemint/` 里的聊天、画板和撤销历史；使用动态图形时还会有一个 `motion/` Remotion 工作区 —— 这样项目库、智能体和渲染器都在同一个地方工作。

## 智能体的工具

| 工具 | 作用 |
| --- | --- |
| `project_read` | 读取整个项目文档。唯一不能改变任何东西的工具。 |
| `project_apply` | 把多个编辑操作作为一个带修订校验的批次应用。 |
| `project_undo` | 撤销最近一次更改；修订号仍然向前推进。 |
| `project_render` | 把影片渲染成 MP4，并报告输出路径、帧数和时长。 |
| `preset_apply` | 应用一个具名创意预设：文字样式、贴纸、特效、调色、字幕样式、模板。 |
| `canvas_read` | 读取规划画板。 |
| `canvas_apply` | 在各自的修订校验下写入规划画板。 |
| `motion_init` | 在项目中启动 Remotion 动态图形工作区，附带可复制的起步合成（或不要）。 |
| `motion_write` | 写入一个动态图形合成 —— 完整场景源码或定向 `edits` —— 以及它在清单中的位置。 |
| `motion_list` | 列出动态图形合成：id、尺寸、长度，以及源码是否存在。 |
| `motion_remove` | 从清单中移除一个合成，可选择同时删除其场景文件。 |
| `motion_stage` | 把项目素材或允许的文件复制到动效工作区的 `public/`，供 `staticFile()` 使用。 |
| `motion_still` | 渲染选定的帧或时间点到 PNG/JPEG，无需渲染整个合成。 |
| `motion_score` | 合成与画面帧同步的立体声配乐和提示点（cues），输出为 `motion/public/audio/` 下的 WAV 素材。 |
| `motion_render` | 把合成渲染成 MP4 —— 缩放时报告真实的输出尺寸 —— 并导入为素材和/或放到时间线上。 |
| `film_inspect` | 检查渲染出的影片：解码、空白或冻结帧、响度、真峰值，以及联系表。 |

在这些之下，常规编辑操作（`clip.add`、`clip.trim`、`clip.update`、`track.add` 等）也由同一份注册表生成为单独的工具，另外还有已启用的插件动作 —— 默认 MCP 界面上共 **33 个工具**。在应用的聊天里，智能体还会额外获得 `web_read` 和 `directory_inspect` 来为宣传片调研产品网站或本地文件夹，以及 `voice_over` / `image_generate` 来通过你的服务商生成语音或图像素材。

工具都会如实标注（`readOnlyHint`、`destructiveHint`），破坏性操作可以在执行前要求你批准。

## 连接外部智能体（MCP）

MCP 服务器与应用说的是同一套操作。两种传输方式：

- **stdio** —— 适用于把服务器作为子进程启动的智能体宿主：

  ```json
  {
    "mcpServers": {
      "xuemint": {
        "command": "node",
        "args": ["packages/mcp/dist/stdio.js"],
        "env": { "XUEMINT_AUTHOR": "agent:my-agent" }
      }
    }
  }
  ```

- **Streamable HTTP** —— 绑定在回环地址上，使用 Bearer 令牌（`xuemint-mcp-http`）；Studio 自身也挂载了同一个 MCP 处理器，所以正在运行的 studio 已经可以连接。

每次调用都传入项目目录和基础修订号；服务器按设计是无状态的。有了这些，外部智能体就能在画布上规划、剪片、调色并渲染 —— 不需要鼠标。动效工具同样在 MCP 上：外部客户端可以搭建 Remotion 工作区、编写和修改场景、暂存素材与音频、合成配乐、渲染静帧、渲染影片，并在交付前运行 `film_inspect` —— 这正是**集成宣传片**技能在应用内部驱动的同一套循环。

## 自带密钥

Xuemint 没有账号系统，也没有自己的服务器。你在**设置 → 服务商**里连接模型服务商：

1. 选择一个服务预设（或选“自定义端点”，填写任意兼容 OpenAI 或 Anthropic 的端点）。
2. 粘贴你的 API 密钥。端点和合理的初始模型会帮你填好。
3. 打开聊天面板，选择服务商和模型，然后开始指挥。

密钥保存在本地一个只有你的用户账户可读的机密文件中，绝不会写入项目文件或日志，也绝不会发送到除你所选服务商之外的任何地方。渲染器永远看不到密钥。

## 技术栈

| 层级 | 技术 |
| --- | --- |
| 桌面外壳 | Electron 44（隐藏边框、与主题同步的原生控件、沙箱化渲染进程、自选的项目文件夹、通过 electron-updater 自动更新） |
| 界面 | React 19、TypeScript 5.9、Vite 8、Zustand 5、十种语言环境并支持 RTL |
| 模式与操作 | Zod —— 供 MCP、聊天和 CLI 共用的一份类型化注册表 |
| 智能体层 | 服务商适配器（兼容 OpenAI + Anthropic）、流式工具循环、技能、ACP 智能体、MCP SDK 1.32 |
| 渲染 | FFmpeg（锁定版本的 LGPL 包；Windows 上使用 `h264_mf` / `libopenh264`）、ASS 字幕、滤镜图调色与运动 |
| 动态图形 | Remotion 4（打包器 + 渲染器），附带 OFL 字体 —— Instrument Sans、Instrument Serif、JetBrains Mono |
| 服务器 | 绑定回环地址的 Node HTTP studio，带令牌认证、支持 Range 请求的媒体传输和渲染队列 |
| 测试 | Vitest 3（单元 + jsdom）、Playwright（端到端 + 无障碍）、真实渲染与动效渲染测试 |
| 工具链 | pnpm 9 工作区、electron-builder、esbuild |

## 仓库结构

```
packages/
  ui/        React editor: timeline, preview, inspector, canvas, chat, settings, i18n
  desktop/   Electron main/preload, window & theme sync, projects folder, updater, bundled FFmpeg, NSIS installer
  studio/    Local HTTP server: projects, assets, renders, chat, providers, plugins
  agent/     Provider adapters, agent turn loop, prompts, skills, secrets, settings, ACP
  mcp/       MCP server (stdio + Streamable HTTP) and the shared tool surface
  core/      Operation layer, project store, undo log, presets, three-way merge
  schema/    Zod schemas for the film, the board, and the wire format
  motion/    Remotion workspace: manifest, scaffold, stills, bridge to the renderer
  render/    FFmpeg filtergraph, encoder selection, captions, stills, contact sheets, score synthesis, film inspection
  plugins/   Plugin manifests, permissions, catalog, GitHub installs, host
  cli/       `xuemint` command line over the same operations
assets/      Brand kit and README screenshots
public/      Preview media and brand identity sources
```

## 快速上手

### 安装 Windows 版本

从 [GitHub Releases](https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest) 下载最新的安装程序。它按用户安装（不会弹出管理员提示）；安装过程允许你更改安装位置，然后会询问项目应该放在哪里（默认是 `Videos\Xuemint`）。后续版本会在应用内提供，更新永远不会碰你的项目文件夹或里面的影片。

如果还没有保存过项目文件夹，首次启动会询问一次 —— **选择文件夹…**、**使用默认位置**或**退出**。你可以随时在**设置 → 项目文件夹**中更改选择；应用会先确认，把你的服务商、密钥和智能体设置带到新根目录（不会覆盖那里已有的东西），然后重启。已经存在于磁盘上的影片留在原处；项目库会打开新文件夹。设置 `XUEMINT_STUDIO_ROOT` 可以固定项目根目录（此时设置中的控件会说明它由环境变量固定）。

**每部影片一个文件夹。** 每部新影片都会在项目根目录下创建为 `<root>\<film-name>\` —— 包含 `project.json`、`assets\`、`out\` 渲染结果、`.xuemint\`（聊天、画板和撤销历史），以及使用动态图形时独立的 `motion\` 工作区。

Windows 可能会显示 SmartScreen 警告，因为当前版本尚未代码签名。如果你信任这次下载，请选择**更多信息 → 仍要运行**。

**前置要求：** Node.js ≥ 22 和 pnpm 9。Windows 是正式发布的桌面目标；studio 和界面也可以在浏览器中运行，用于开发。

```bash
pnpm install
pnpm typecheck        # build every package (tsc -b)
```

### 运行桌面应用

```bash
pnpm --filter @xuemint/desktop fetch:ffmpeg   # once: pinned, checksum-verified FFmpeg
pnpm dev:app                                  # build UI + main, launch Electron
```

### 在浏览器中运行（开发）

```bash
pnpm --filter @xuemint/studio start   # prints a loopback URL with an access token
pnpm dev:ui                           # Vite dev server, proxies /api to the studio
```

### 构建 Windows 安装程序

```bash
pnpm --filter @xuemint/desktop build  # UI + main + FFmpeg + electron-builder
```

安装程序和未打包的应用会出现在 `packages/desktop/release/`。

## 渲染与导出

渲染器根据项目文档构建 FFmpeg 滤镜图 —— 裁剪、变速、淡入淡出、转场、调色、运动、文字、贴纸和字幕 —— 并使用平台可发行的 H.264 编码器编码（Windows 上为 `h264_mf`，`libopenh264` 作为后备；`libx264` 仅作为开发时的覆盖项）。导出支持画幅预设（不匹配的影片会被填充，绝不拉伸）、集成响度目标（例如流媒体母版用 `-14` LUFS）、封面静帧、联系表，以及 SRT/ASS 附属字幕文件。渲染在可取消的队列中运行，并带进度事件。

动态图形通过 Remotion 渲染（`motion_render`，用 `motion_still` 渲染选定帧或时间点）。配乐合成器（`motion_score`）和影片检查器（`film_inspect`）位于 `@xuemint/render` 中，所以应用内智能体和外部 MCP 客户端共享同一份代码，用于帧同步的音乐与提示点、解码检查、空白/冻结帧检测、响度、真峰值余量和联系表。

## 质量与测试

整套测试全部通过：**145 个文件中的 1005 项测试**（单元、组件、服务器、MCP、渲染、动效和 CLI），外加带无障碍检查的 Playwright 端到端用例和真实渲染测试。

```bash
pnpm typecheck      # types across the workspace
pnpm test           # full Vitest suite
pnpm test:e2e       # Playwright end-to-end (needs FFmpeg on PATH or XUEMINT_FFMPEG)
pnpm test:render    # real render pipeline checks
```

## 演示

这个演示用两种方式驱动同一次剪辑 —— 先通过 MCP 由外部智能体完成，再通过应用内聊天 —— 都只凭一条提示：

> 围绕主题 **"THE WORLD IS YOURS"** 做一次强烈的剪辑 —— 要那种街头奋斗圣歌的能量：黑暗、带劲、凯旋。用视频片段作为画面，用音频床作为底下的歌曲。跟着节拍剪得狠、剪得快。片头淡入，片尾淡出，画面与音乐一同退场。调成暗黑有力的色调，给镜头加上运动让它们会呼吸，并把 **"THE WORLD IS YOURS"** 像标题卡一样打在屏幕上。把这次剪辑做到近乎完美。

**60 秒试一试：**

1. 带上你自己的密钥 —— 任意服务商预设，或自定义端点。
2. 加载一个片段（或几个）。
3. 粘贴提示。
4. 发送 —— 看着智能体实时剪辑并渲染出一部完整的影片。

或者打开输入框的 `+` 菜单，选择 **集成宣传片**，把网站 URL（或本地产品文件夹）、要展示的软件和你的方向交给智能体 —— 它会调研品牌、写出分镜和镜头表、暂存所需素材、给影片配乐、渲染，并在交付前检查一遍。

本地运行 · 你的密钥 · 你的素材 · 你的影片。

## 贡献

欢迎提交错误报告、功能想法和文档修正 —— 请先从 [CONTRIBUTING.md](../CONTRIBUTING.md) 开始。Xuemint Studio 是依据 EULA 的源代码可见软件，不是开源软件；代码贡献仅在获得许可方单独书面协议的情况下才被接受，所以发送大补丁之前请先开一个 issue。

- [行为准则](../CODE_OF_CONDUCT.md) —— 我们在 issue、拉取请求和发布中的行为期望。
- [安全政策](../SECURITY.md) —— 私下报告漏洞；绝不要在公开 issue 中报告。
- [Issue 模板](https://github.com/Rehan-nawroz/Xuemint-Studio/issues/new/choose) —— 错误报告和功能请求。
- [发布流程](../.github/RELEASING.md) —— 推送到 `main` 如何变成更新，以及如何跳过一次发布。

## 许可证

Xuemint Studio 是**依据专有的最终用户许可协议（EULA）源代码可见的软件** —— 见 [`LICENSE`](../LICENSE)。它**不是**开源软件。

简而言之：

- 你可以**阅读和研究源代码**，并**免费安装和运行本软件，用于个人、教育和评估目的**。
- 未经事先书面许可，你**不得**再分发源代码或二进制文件、发布分支，或**将本软件或其代码用于商业用途**。
- Xuemint 名称和徽标未授权用于其他产品。
- 第三方组件（Electron、React、FFmpeg、Lucide 等）仍遵循各自的许可证。

商业授权或任何许可请求，请在本仓库开 issue。安全问题应按照 [SECURITY.md](../SECURITY.md) 处理，而不是公开 issue。

## 致谢

- [Electron](https://www.electronjs.org/)、[React](https://react.dev/)、[Vite](https://vite.dev/)、[Zustand](https://zustand.docs.pmnd.rs/)、[Zod](https://zod.dev/)、[Vitest](https://vitest.dev/)、[Playwright](https://playwright.dev/) —— 基石。
- [FFmpeg](https://ffmpeg.org/) —— 渲染引擎（LGPL 包，许可证随二进制一同分发）。
- [Remotion](https://www.remotion.dev/) —— 用于动态图形的程序化视频；Instrument Sans、Instrument Serif 和 JetBrains Mono 依据 SIL Open Font License 分发。
- [Lucide](https://lucide.dev/) —— 免版税图标（ISC 许可证），以及我们自己的图标集。
- [Model Context Protocol](https://modelcontextprotocol.io/) —— 外部智能体连接使用的开放工具接口。

<p align="center">
  <img src="../assets/brand/xuemint-sprite-badge-512.png" alt="" width="48" /><br/>
  <sub>Xuemint Studio —— 铸造而成，而非模板套用。</sub>
</p>
