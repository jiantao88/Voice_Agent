# AI 面试助手 (voice-to-text)

基于 Electron 的 AI 面试助手，支持实时语音转写、RAG 知识检索和智能面试辅助。

## 功能

- **实时语音转写** — 云端（豆包 ASR）或本地（sherpa-onnx Paraformer）双引擎
- **系统音频捕获** — 会话页可直接开启「对方 · 系统声音」。macOS 14.2 及以上优先使用 Core Audio Tap，其他情况使用 Electron 回环采集电脑播放的声音，麦克风单独采集自己的声音，两路各自转写并显示音量。若双路无法建立，会提示检查权限。系统播放器有声音时，「对方」应显示「有声音」；戴耳机可进一步减少外放串音。
- **面试者模式** — VAD 自动分段 → AI 提取问题 → RAG 搜索知识库 + Web → 流式生成参考答案
- **面试官模式** — 输入 JD，AI 推荐面试问题 / 评估候选人回答
- **PDF/Markdown 知识库** — 上传文档自动分析、分块、向量化；二级分组（岗位→领域）自动分类；全屏管理界面支持 CRUD、搜索、自动分类
- **跨岗位智能搜索** — 加权评分而非硬过滤，当前岗位优先但跨岗位问题也能命中
- **对话上下文感知** — 多轮面试对话缓冲，结合上下文理解面试官真正意图
- **RAG 调试面板** — 可视化问题提取 → 搜索 → 排序 → Prompt 组装的全流程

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
