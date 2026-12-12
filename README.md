# AI 面试助手 (voice-to-text)

基于 Electron 的 AI 面试助手，支持实时语音转写、RAG 知识检索和智能面试辅助。

## 功能

- **实时语音转写** — 云端（豆包 ASR）或本地（sherpa-onnx Paraformer）双引擎
- **系统音频捕获** — 会话页可直接开启「对方 · 系统声音」。macOS 14.2 及以上优先使用 Core Audio Tap，其他情况使用 Electron 回环采集电脑播放的声音，麦克风单独采集自己的声音，两路各自转写并显示音量。若双路无法建立，会提示检查权限。系统播放器有声音时，「对方」应显示「有声音」；戴耳机可进一步减少外放串音。
- **面试者模式** — 根据转写识别问题，检索本地知识库后生成参考答案
- **面试官模式** — 输入 JD，AI 推荐面试问题 / 评估候选人回答
- **PDF/Markdown 知识库** — 上传文档自动分析、分块、向量化；二级分组（岗位→领域）自动分类；全屏管理界面支持 CRUD、搜索、自动分类
- **跨岗位智能搜索** — 加权评分而非硬过滤，当前岗位优先但跨岗位问题也能命中
- **对话上下文感知** — 多轮面试对话缓冲，结合上下文理解面试官真正意图
- **RAG 调试面板** — 可视化问题提取 → 搜索 → 排序 → Prompt 组装的全流程

## 实时问答与悬浮窗

macOS 上双击 [启动语音助手.command](启动语音助手.command)。原来的「启动算法助手」也指向同一个新版，默认打开面试辅助。首次构建本地预览版用 `npm run package:live`，开发调试用 `npm start`。启动脚本向应用提供项目 `.env` 的路径，密钥不随应用分发。修改配置或安装新版后，先保存会话并完全退出旧版再启动。打包时有 Swift 编译器即可构建 Apple Vision 识字组件。

### 四种场景共用的操作

- **直接提问**　面试辅助、算法题、文档讨论和在线庭审共用输入框、截图、转写问答和悬浮窗。点击某一段旁边的「AI 回答」只提交该段文字，不会顺带发送待确认图片。也可以选中转写后按 ⌘ Enter 或 Ctrl Enter。无需录音即可输入问题。Enter 发送，Shift + Enter 换行。
- **追问和新话题**　默认按内容判断。讲 React Native 原理会独立回答，随后说「再具体讲讲它是如何调用原生模块的」会引用前一条回答。明确改条件时才沿用算法题。自动判断有误时，在输入框下方指定本次使用「独立提问」「追问上文」或「算法解题」，再发送或点转写旁的「AI 回答」。文档与庭审使用各自的材料整理提示，可打开回答依据核对。
- **截图**　按 ⌘⇧2 或点「截图」。已授权时可框选，空格切换到选窗口，Esc 取消。无权限或框选失败时显示其他方式。macOS 15 及以上可尝试「截图 ▾ → 系统选窗并裁剪」，选窗后只取一帧并立即停止共享。在预览上拖动选区，确认后图片进入待发送区。也可按 Control + Shift + Command + 4 框选，再回助手按 Command + V，或拖入 PNG/JPEG。每个问题最多四张，每张不超过 24 MB。点击发送会将缩放后的图片交给配置的模型。也可等本地识字完成后点「转为文字」，检查数字和公式再发送文字。截图临时文件读取后移除，原图不写入会话数据库。
- **自动回答**　启用「对方 · 系统声音」和「自动回答」，再点「开始会话」。独立的麦克风通道只转写，仍能手动点击「AI 回答」。只用麦克风时依赖说话人区分。启用云端语音识别会将音频交给豆包，本地音频留存由设置控制。
- **悬浮模式**　拖动左上角「移动」或顶部空白处。聚焦「移动」后也可以用方向键微调，Shift 加快。拖动中间分隔线，或点「转写」收起左栏。A− 和 A+ 调字号，底色滑杆只改变背景，文字保持不透明。字号、底色和分栏宽度会记住，同次运行还会记住窗口位置和尺寸。右上角 ↗ 返回主窗，两个窗口同步草稿和回答。系统需授予相关录音和屏幕权限。悬浮窗启用内容保护，[ScreenCaptureKit 仍可能捕获窗口](https://www.electronjs.org/docs/latest/api/browser-window#winsetcontentprotectionenable-macos-windows)。
- **历史与会话**　顶部下拉框可切换或从旧回答继续，当前列表最多保留 32 项。「新对话」、切换场景或岗位、结束会话会清空这份上下文。已确认的回答保存在本机历史，录音期间完成的回答也进入会话报告。草稿未确认时不会写入历史。

[查看普通问答悬浮窗](docs/previews/live-floating.png) · [查看算法解题悬浮窗](docs/previews/coding-floating.png)（本地模拟会话，图中耗时不代表云端速度）

### 同名应用已授权却仍然无法截图

从启动脚本打开的本机预览版位于 `out/voice-preview/voice-to-text-darwin-arm64/voice-to-text.app`（Apple 芯片）。请先保存会话并用 ⌘Q 退出旧版。应用只允许一个实例运行，关闭窗口可能仍有进程在后台。

1. 打开「截图 ▾ → 已打开权限仍提示授权？」。用「定位当前应用」核对具体路径。这里显示的是正在运行的应用检测到的权限状态。
2. 用「打开录屏设置」核对「录屏与系统录音」里的应用，必要时用加号选中刚才定位到的这份应用。「仅系统录音」不能授予屏幕图像访问。按系统提示重启后再检查。
3. 本地默认使用临时签名，重建应用时身份可能发生变化。有本机签名证书时可在构建前设置 `VOICE_SIGN_IDENTITY` 并保持相同签名身份。参见 [Apple 关于签名要求的说明](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements?changes=_3_3)。
4. 不想授权整屏时，使用[系统截图到剪贴板](https://support.apple.com/zh-cn/102646)再粘贴。也可以用「系统选窗并裁剪」，该入口依赖 [Electron 系统选择器](https://www.electronjs.org/docs/latest/api/session#sessetdisplaymediarequesthandlerhandler-opts) 可用。程序不会替你自动选择屏幕。

### 延迟和准确性

- 自动回答可在系统声音中识别到稳定、完整的问句或明确改题时提前开始。显示「转写待确认」时结果仍可能变化。若定稿纠正了条件，旧草稿会被撤回。界面「首字」从开始处理请求计时，包含检索，不含语音识别。
- 直连模式会在系统声音的转写开始后预热模型服务连接。预热只向服务域名发送 HEAD 请求，不附加密钥或转写。纯文字请求等待 1.25 秒仍未返回内容，或在首段前发生网络或服务端错误时，最多并发补发一次相同的请求。保留先返回正文的一路，同一回答不会混用两个结果。**提前请求、补发和取消都可能产生模型费用**。在 `.env` 设置 `LIVE_HEDGE_MS=0` 关闭补发。关闭自动回答可停用语音提前请求。图片请求不并发补发。
- 识别服务保留二遍识别，实时热词使用 [豆包流式接口](https://docs.volcengine.com/docs/doubao-voice/bidirectional-streaming-automatic-speech-recognition-websocket?lang=zh) 的 `request.corpus.context`。数字、比较符和否定条件发生变化时撤销旧草稿。当前对话中，普通重复问题在检索后匹配完整请求、模型和语言，可复用两分钟内已确认的纯文本回答。复用会标注，重试可强制重新生成。
- 对明确禁止排序、堆、正则等的文字编程请求，本地检查部分常见冲突操作。发现冲突时撤回草稿，带上约束再生成一次，仍冲突则不保存。额外调用可能计费。检查只覆盖有限的代码模式。
- 对可重复选堆、固定次数、每次移除 floor(x/d) 的石堆问题，只有条件、样例和 Python 签名匹配，且仅切换极值目标时才用本地求解器。小样例最多穷举 50,000 种操作序列。其他情况由模型回答。用户可点「重试」重新请求模型。应用不会执行模型生成的代码。
- `VISION_MODEL` 可指定视觉模型，`CODING_MODEL` 可指定算法模型。未设置则沿用聊天模型。Cursor 仅支持文字，模型拒收图片且全部图片有本地识别文字时会尝试文字输入。`CODING_MAX_TOKENS` 默认 6144。`CODING_REASONING_EFFORT` 可单独指定算法推理强度。直连 gemini-3.5-flash-lite 默认使用 low。

### 本地验证

运行 `npm test`。使用 `node scripts/check-local-piles.mjs` 可通过 Python 3 将固定的本地求解模板与独立穷举对照 4 万组。构建后用 `npm run test:coding-ui` 检查桌面交互，覆盖四种场景、鼠标拖动前后的原生坐标、草稿同步、自动改题和手动切换话题。测试使用隔离存储、模拟模型和静音轨道。

真实语音测试需要 macOS 的 Tingting 语音和模型额度。运行 `node scripts/speech-benchmark.mjs --live --all` 会发送 14 条固定的合成音频及转写，不录取现场音频。查看[逐项测试结果与计时口径](docs/voice-benchmark.md)。

## 快速开始

```bash
npm install
cp .env.example .env   # 填入 API Key
npm start
```

## 环境变量（`.env`）

开发模式读取项目根目录的 `.env`。macOS 打包版从 `~/Library/Application Support/voice-to-text/.env` 读取本机配置，重启应用后生效。

| 变量 | 用途 | 必填 |
|------|------|------|
| `LLM_PROVIDER` | LLM 提供商：`openai`（默认）、`direct` 或 `cursor` | 否 |
| `LLM_API_KEY` | LLM API 密钥（OpenAI 兼容模式） | OpenAI 模式必填 |
| `LLM_BASE_URL` | LLM API 地址，默认 `https://api.openai.com/v1` | 否 |
| `MAIN_MODEL` | 主模型名称，默认 `vtrix-gemini-3-flash-preview` | 否 |
| `FAST_MODEL` | 快速聊天模型，默认同 MAIN_MODEL | 否 |
| `DIRECT_LLM_BASE_URL` | `direct` 模式的兼容 API 地址；不填则复用 `EMBEDDING_BASE_URL` | 否 |
| `DIRECT_LLM_API_KEY` | `direct` 模式的 API 密钥；不填则复用 `EMBEDDING_API_KEY` | 否 |
| `DIRECT_LLM_MODEL` | `direct` 模式的聊天模型，默认 `gemini-3.6-flash` | 否 |
| `DIRECT_LLM_REASONING_EFFORT` | `direct` 模式的推理强度；面试快答默认 `none` | 否 |
| `CURSOR_API_KEY` | Cursor Cloud Agent API Key | Cursor 模式必填 |
| `CURSOR_BASE_URL` | Cursor API 地址，默认 `https://api.cursor.com/v1` | 否 |
| `CURSOR_REPOSITORY` | Agent 关联的 GitHub 仓库；面试助手默认使用无仓库 Agent | 否 |
| `CURSOR_REPOSITORY_REF` | Agent 起始分支，默认 `main` | 否 |
| `CURSOR_AGENT_ID` | 复用已有 Cursor Agent；填写后无需自动创建 | 否 |
| `CURSOR_MODEL` | Cursor 模型 ID；不填时使用自动路由 | 否 |
| `CURSOR_MODEL_FAST` | 设置为 `true` 时启用模型的 Fast 变体 | 否 |
| `CURSOR_MODEL_EFFORT` | 支持 Effort 的模型可设置 `minimal` / `low` / `medium` / `high` | 否 |
| `CURSOR_TIMEOUT_MS` | Cursor 单次运行超时，默认 120000ms | 否 |
| `EMBEDDING_BASE_URL` | Embedding API 地址；不填则复用 `LLM_BASE_URL` | 否 |
| `EMBEDDING_API_KEY` | Embedding API 密钥；不填则复用 `LLM_API_KEY` | 否 |
| `EMBEDDING_MODEL` | Embedding 模型，默认 `text-embedding-3-small` | 否 |
| `TAVILY_API_KEY` | Tavily Web 搜索 API 密钥（当前面试回答流程不调用 Web 搜索） | 否 |
| `DOUBAO_API_KEY` | 豆包 ASR API 密钥 | 否（仅云端识别需要） |
| `DOUBAO_HOTWORDS` | 逗号分隔的豆包直传热词；不填时使用内置前端/RN 技术词 | 否 |
| `DOUBAO_HOTWORD_ID` | 豆包自学习平台热词表 ID | 否 |
| `DOUBAO_HOTWORD_NAME` | 豆包自学习平台热词表名称（与 ID 二选一） | 否 |

本地 Paraformer 适合离线和低延迟场景，但不支持热词增强。中英文技术词较多时，建议使用豆包云端识别；应用会直传内置技术词上下文，并对两种识别结果统一做轻量术语纠错。

### 使用 Cursor Cloud Agent

Cursor 模式通过 Cloud Agent 的 Run API 和 SSE 事件生成回答，不是 OpenAI 兼容接口。首次请求会创建一个无仓库的只读 Agent，并在当前应用进程内复用；也可以通过 `CURSOR_AGENT_ID` 指定已有 Agent。只有确实需要仓库上下文时才配置 `CURSOR_REPOSITORY`。

```env
LLM_PROVIDER=cursor
CURSOR_API_KEY=your-cursor-cloud-agent-api-key
CURSOR_MODEL=composer-2.5
CURSOR_MODEL_FAST=true

# Cursor 不提供 Embedding，知识库仍需单独的兼容服务
EMBEDDING_BASE_URL=https://api.openai.com/v1
EMBEDDING_API_KEY=your-embedding-api-key
EMBEDDING_MODEL=text-embedding-3-small
```

Cloud Agent API Key 需要在 Cursor Dashboard 的 **Cloud Agents → My Settings → API Keys** 中创建。项目会关闭 `autoCreatePR` 并向 Agent 注入只读约束，但 Cursor 模式仍具有比普通聊天 API 更高的延迟和资源开销。

### 使用低延迟直连模式

`direct` 使用 OpenAI 兼容的聊天接口，不创建 Cursor Cloud Agent。若兼容服务同时支持聊天和 Embedding，可以直接复用 `EMBEDDING_BASE_URL` / `EMBEDDING_API_KEY`；这里复用的是服务地址和凭证，回答过程不会调用 Embedding。

```env
LLM_PROVIDER=direct
DIRECT_LLM_MODEL=gemini-3.6-flash
DIRECT_LLM_REASONING_EFFORT=none
EMBEDDING_BASE_URL=https://aihubmix.com/v1
EMBEDDING_API_KEY=your-compatible-api-key
```

## 技术栈

- Electron 41 + Electron Forge + Vite
- sherpa-onnx-node（本地 ASR）
- OpenAI SDK（LLM，兼容接口）
- Tavily（仅保留兼容，面试回答流程已关闭 Web 搜索）
- 本地向量存储（cosine similarity）

## 构建

```bash
npm run package   # 打包
npm run make      # 生成安装包
```
