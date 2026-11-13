---
name: AI 面试助手
description: 实时 AI 面试桌面伴侣，语音转写 + 知识检索 + 对话式辅助
colors:
  midnight-canvas: "#0f0f0f"
  deep-panel: "#151515"
  surface: "#1a1a1a"
  elevated-surface: "#1e1e1e"
  input-well: "#2a2a2a"
  border-rest: "#2a2a2a"
  border-subtle: "#252525"
  border-hover: "#3a3a3a"
  border-strong: "#333333"
  signal-blue: "#4a9eff"
  signal-blue-deep: "#1a5fb4"
  signal-green: "#4aff9e"
  signal-green-soft: "#68d391"
  signal-red: "#ee5555"
  signal-amber: "#f2c078"
  code-gold: "#e8b86d"
  text-primary: "#e0e0e0"
  text-heading: "#cccccc"
  text-secondary: "#aaaaaa"
  text-muted: "#888888"
  text-dim: "#666666"
  text-ghost: "#555555"
  tag-pdf-bg: "#2a1a3a"
  tag-pdf-text: "#c8a8ff"
  tag-markdown-bg: "#1a2a2a"
  tag-markdown-text: "#88c8c8"
  tag-manual-bg: "#2a2a1a"
  tag-manual-text: "#c8c888"
  tag-group-bg: "#1a2a3a"
  tag-group-text: "#8ac8ff"
  review-surface: "#101722"
  review-border: "#25384f"
  review-text: "#8da0b8"
  review-heading: "#e5f0ff"
typography:
  heading:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: "normal"
  meta:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "10px"
    fontWeight: 600
    lineHeight: 1.2
rounded:
  xs: "3px"
  sm: "4px"
  md: "6px"
  lg: "8px"
  pill: "20px"
  full: "50%"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
components:
  button-primary:
    backgroundColor: "{colors.signal-blue-deep}"
    textColor: "#ffffff"
    rounded: "{rounded.sm}"
    padding: "3px 10px"
  button-primary-hover:
    backgroundColor: "#2a6fd4"
    textColor: "#ffffff"
  button-ghost:
    backgroundColor: "{colors.input-well}"
    textColor: "{colors.text-secondary}"
    rounded: "{rounded.sm}"
    padding: "3px 10px"
  button-ghost-hover:
    backgroundColor: "{colors.input-well}"
    textColor: "#ffffff"
  button-danger:
    backgroundColor: "{colors.input-well}"
    textColor: "{colors.signal-red}"
    rounded: "{rounded.sm}"
    padding: "3px 10px"
  button-danger-hover:
    backgroundColor: "#4a1a1a"
    textColor: "{colors.signal-red}"
  button-record:
    backgroundColor: "{colors.input-well}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.pill}"
    padding: "6px 16px"
  button-record-active:
    backgroundColor: "#5a1a1a"
    textColor: "#ff8888"
  input-default:
    backgroundColor: "{colors.input-well}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.sm}"
    padding: "6px 8px"
  input-focus:
    backgroundColor: "{colors.input-well}"
    textColor: "{colors.text-primary}"
  chip-tag:
    backgroundColor: "{colors.tag-group-bg}"
    textColor: "{colors.tag-group-text}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  card-chunk:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text-secondary}"
    rounded: "{rounded.lg}"
    padding: "12px 14px"
  card-chunk-hover:
    backgroundColor: "{colors.elevated-surface}"
    textColor: "{colors.text-secondary}"
---

# Design System: AI 面试助手

## 1. Overview

**Creative North Star: "知识副驾 (The Knowledge Co-pilot)"**

长途驾驶中可靠的副驾驶。不抢方向盘，不分散注意力，在你犹豫时指路，在你自信时安静。

这个设计系统服务于一个在高压场景下运行的桌面工具。用户正在面试中，他们的认知带宽已经被占满；界面的每个像素都必须证明自己值得存在。视觉语言是暗色调的、分层的、安静的，信息通过背景色的微妙梯度浮现，而非通过装饰元素抢夺注意力。

信号色承担了唯一的"说话"角色：蓝色标记面试官的信息和可交互的元素，绿色标记候选人自己的内容和成功状态，红色仅用于录音状态和危险操作，琥珀色用于警告和需要注意的薄弱点。除此之外，一切都是灰调的，像一间隔音良好的工作间。

这个系统明确拒绝：企业后台的灰蒙蒙和弹窗轰炸、招聘平台的视觉噪音和推销感、AI SaaS 模板的渐变卡片和"AI 驱动"装饰徽章。智能应该通过结果的质量被感知，而非通过视觉装饰。

**Key Characteristics:**
- 暗色分层：4 级背景色梯度（#0f0f0f → #151515 → #1a1a1a → #1e1e1e）构建深度，不依赖阴影
- 信号色体系：蓝/绿/红/琥珀各有唯一语义角色，绝不混用
- 密度优先：13px 基准字号、8px 基础间距，为技术人员优化的信息密度
- 温和交互：6px 圆角、0.15-0.2s 过渡、hover 时微妙的边框和背景变化
- macOS 原生感：系统字体栈、可拖拽标题栏、toggle 开关风格

## 2. Colors: The Signal Lamp Palette

一盏信号灯的调色板：大面积的深色中，少量的色彩精准地传递状态。

### Primary

- **信号蓝 (Signal Blue)** (#4a9eff): 系统中最活跃的引导色。用于面试官标识、可交互元素的激活态、搜索框聚焦、模式切换的选中态。它是"你可以点这里"和"这来自面试官"的统一信号。
- **深沉蓝 (Signal Blue Deep)** (#1a5fb4): 主按钮和 toggle 开关的填充色。比信号蓝更沉稳，用于需要"确认"语义的交互元素。

### Secondary

- **信号绿 (Signal Green)** (#4aff9e): 候选人的声音标识和积极反馈。说话人 "我" 的边框色、agent 步骤完成态、知识库命中反馈、模型下载进度条。它是"属于你"和"进展顺利"的统一信号。
- **柔和绿 (Signal Green Soft)** (#68d391): 绿色的降饱和变体，用于知识匹配状态等不需要强烈视觉冲击的成功提示。

### Tertiary

- **信号红 (Signal Red)** (#ee5555): 仅用于录音中的脉冲动画和危险操作。整个系统中出现频率最低的信号色。
- **琥珀警示 (Signal Amber)** (#f2c078): 面试复盘中的薄弱环节标记、无问题检测提示。比红色更轻，传达"需要注意"而非"出了问题"。
- **代码金 (Code Gold)** (#e8b86d): AI 回复中行内代码的高亮色。让技术内容在灰色文本流中自然跳出。

### Neutral

- **午夜画布 (Midnight Canvas)** (#0f0f0f): 应用最深层背景，body 的基底色。
- **深层面板 (Deep Panel)** (#151515): 转写区域、AI 回复区域等内容面板的沉降背景。
- **表面层 (Surface)** (#1a1a1a): 头部栏、侧边栏、悬浮面板的标准表面色。
- **浮起层 (Elevated Surface)** (#1e1e1e): 设置面板、hover 态等需要微妙"浮起"感的表面。
- **输入凹陷 (Input Well)** (#2a2a2a): 输入框、按钮的背景，通过比表面更亮一级来传达"这里可以操作"。
- **静息边框 (Border Rest)** (#2a2a2a): 分隔线和容器边框的默认色，几乎与背景融为一体。
- **强调边框 (Border Strong)** (#333333): 输入框边框、设置面板边框等需要更清晰分隔的边界。

### Category Tags

文档类型通过独立的色彩通道标识，每种类型有专属的背景/前景色对：

- **PDF** (#2a1a3a / #c8a8ff): 紫色调，AI 分析过的结构化文档
- **Markdown** (#1a2a2a / #88c8c8): 青色调，手动编写的知识文档
- **Manual** (#2a2a1a / #c8c888): 金色调，手动创建的知识片段
- **Group** (#1a2a3a / #8ac8ff): 蓝色调，岗位和领域分组标签

### Named Rules

**The Four Lamps Rule.** 整个系统只有四种信号色：蓝、绿、红、琥珀。每种有且只有一个语义角色。如果你需要第五种颜色，你需要的是重新思考信息架构，而不是扩展调色板。

**The Tinted Neutral Rule.** 不同功能区域的深色背景带有极微弱的色相倾向——面试官相关区域偏蓝（#0d1f2d, #1a2a3a），候选人相关区域偏绿（#0d2d1f, #1a3a2a），知识分析偏紫（#1a1a2a），复盘区域偏蓝灰（#101722）。这种倾向不应被有意识地注意到，它在潜意识层面强化分区感。

## 3. Typography

**System Font:** -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif

**Character:** 单一系统字体栈，服务于跨平台一致性和桌面原生感。没有装饰性字体选择；排版层级完全通过字号和字重建立。这是一个实用工具的排版，不是杂志。

### Hierarchy

- **Heading** (600, 14-16px, 1.4): 面板标题（知识库全屏标题 16px，设置面板标题 14px）和 logo。系统中最大的文字也只有 16px，这是刻意的克制。
- **Body** (400, 13px, 1.6-1.7): 转写文本、AI 回复内容、知识片段正文。1.6 的行高确保在长时间阅读中不疲劳。AI 回复区域行高 1.7，因为内容通常更长更密。
- **Label** (500, 11-12px, 1.3): 按钮文字、设置项名称、文件名、PDF 状态。系统中数量最多的文字层级。
- **Meta** (600, 10px, 1.2): 时间戳、说话人标识、知识片段数量、分数指标。字重 600 弥补了极小字号带来的可读性损失。侧边栏分组标题使用 uppercase + letter-spacing: 0.5px。

### Named Rules

**The 16px Ceiling Rule.** 系统中没有任何文字超过 16px。这不是遗漏，是设计决策。面试工具不需要 hero headline，它需要每个字都被快速扫视到。

## 4. Elevation: The Tonal Staircase

这个系统不使用 box-shadow。深度完全通过背景色的分层传达：#0f0f0f（最深）→ #151515 → #1a1a1a → #1e1e1e → #2a2a2a（最浅/可交互）。

每一级的色差约为 0x0B（11），足够在暗色环境中被感知，又不会因对比过强而产生"挖洞"感。这种方法在 macOS 暗色模式中比阴影更自然，因为阴影在纯黑背景上难以感知。

唯一的例外是抽屉遮罩层（rgba(0,0,0,0.5)），它使用半透明黑色而非色阶，因为它的语义不是"更深的表面"，而是"屏蔽背景"。

### Named Rules

**The Flat-by-Default Rule.** 所有表面静止时都是平的。没有任何元素有默认阴影。如果你想让什么东西"浮起来"，给它一个更亮的背景色，而不是一个 box-shadow。

## 5. Components

### Buttons

温和而可靠的手感：圆角适中（4px），padding 紧凑，过渡时间 0.2s。按钮不试图吸引注意力，但在 hover 时给出明确的反馈。

- **Shape:** 轻微圆角（4px），录音按钮例外使用药丸形（20px）以突出其特殊语义
- **Primary:** 深沉蓝填充（#1a5fb4），白色文字，hover 时亮一级（#2a6fd4）。用于"上传"、"保存"等确认性操作
- **Ghost:** 输入凹陷背景（#2a2a2a），灰色边框（#333），灰色文字（#aaa），hover 时文字变白、边框变亮。系统中最常见的按钮形态
- **Danger:** 与 ghost 相同的形态，但文字为信号红（#e55），hover 时背景变为暗红（#4a1a1a）
- **Record:** 药丸形（20px radius），左侧有一个 10px 的圆形指示灯。录音中时背景变暗红，指示灯变红并有 1.5s 的呼吸脉冲动画。这是系统中动画最丰富的元素
- **Hover/Focus:** 所有按钮 hover 时 border-color 和 color 同时变化（0.2s ease）。focus 态用信号蓝边框（#4a9eff）标识

### Chips / Tags

分类标签是知识库中最重要的快速识别元素，每种文档类型有专属色彩通道。

- **Style:** 药丸形（10px radius），紧凑的 padding（2px 8px），10px 字号 + 500 字重
- **Variants:** PDF（紫调）/ Markdown（青调）/ Manual（金调）/ Group（蓝调），每种有独立的背景/前景色对
- **State:** 无选中/取消选中的切换；标签是只读的类型标识符

### Cards / Containers

知识片段卡片和面试历史条目是系统中主要的容器形态。

- **Corner Style:** 温和圆角（8px），比按钮的 4px 更柔和，传达"内容区域"而非"操作控件"
- **Background:** 表面层（#1a1a1a），hover 时提升到浮起层（#1e1e1e）
- **Shadow Strategy:** 无阴影。背景色变化 + 边框色变化（#252525 → #3a3a3a）传达 hover 态
- **Border:** 1px solid，静息态几乎与背景融合（#252525），hover 时微妙变亮
- **Internal Padding:** 12px 14px，正文区域限高 80px 并用渐变遮罩截断（linear-gradient to surface color）
- **Hover Actions:** 操作按钮组在静息态 opacity: 0，hover 时 0.15s 过渡到 opacity: 1

### Inputs / Fields

输入框是系统中"邀请操作"的核心元素。

- **Style:** 输入凹陷背景（#2a2a2a），强调边框（#333），小圆角（4px），12-13px 字号
- **Focus:** 边框变为信号蓝（#4a9eff），搜索框同时背景微亮（#1a1a1a → #1e1e1e）
- **Textarea:** 继承系统字体、可纵向拉伸、1.7 行高。知识库编辑区最小高度 200px
- **Toggle Switch:** 36×20px 药丸形，滑块 16×16px 圆形。off 态灰色（#333 / #888），on 态深沉蓝（#1a5fb4 / #fff），0.2s 过渡

### Navigation

- **Header Bar:** 45px 固定高度，表面层背景，底部 1px 边框。macOS 拖拽区域（-webkit-app-region: drag），控件区域 no-drag
- **Mode Switch:** 分段控件样式，2px 内 padding 的容器（#2a2a2a），4px 圆角的选项按钮。激活态信号蓝填充 + 白色文字，非激活态无背景 + 灰色文字
- **Sidebar (知识库):** 220px 固定宽度，深层面板背景（#151515）。分组标题 10px uppercase + 0.5px letter-spacing。列表项 6px 8px padding，hover 时背景微亮，激活态带色相偏移（蓝调或绿调）

### Transcript Segments (签名组件)

转写段落是这个产品最具辨识度的组件——它同时承载了说话人标识、实时状态和交互入口。

- **Structure:** 左侧 3px 边框标识说话人（蓝 = 面试官，绿 = 我），底部 1px 分隔线，hover 时背景微亮
- **States:** 默认（透明左边框）→ 录音中（红色或对应说话人色左边框 + 斜体文字）→ 选中（带色相偏移的深色背景 + 对应说话人色左边框）
- **AI 按钮:** 右侧浮动的小按钮（"AI 分析"），偏蓝背景/边框/文字（#1a3a5a / #2a5a8a / #8ac8ff），hover 时变亮变白
- **Speaker Label:** 10px、600 字重、与左边框同色的文字标识

## 6. Do's and Don'ts

### Do:

- **Do** 通过背景色梯度（#0f0f0f → #151515 → #1a1a1a → #1e1e1e → #2a2a2a）传达深度层级，永远不使用 box-shadow
- **Do** 为每种信号色保持唯一的语义角色：蓝 = 面试官/交互、绿 = 候选人/成功、红 = 录音/危险、琥珀 = 警告
- **Do** 在面试进行中保持布局绝对稳定，关键信息（AI 回答、检测到的问题）出现在视线所及之处，不触发布局偏移
- **Do** 使用色相微调的深色背景区分功能区域（蓝调 = 面试官相关，绿调 = 候选人相关，紫调 = 知识分析），让分区在潜意识层面被感知
- **Do** 在所有非必要动画中尊重 `prefers-reduced-motion`，录音脉冲动画除外（它是安全关键的状态指示）
- **Do** 使用 0.15-0.2s 的过渡时间，ease-out 曲线。够快到不让人等，够慢到被注意到

### Don't:

- **Don't** 添加任何装饰性渐变、光效或粒子效果。PRODUCT.md 明确拒绝"AI SaaS 模板的渐变卡片和悬浮光球"
- **Don't** 使用超过 1px 的 border-left 或 border-right 作为装饰性侧边条纹。转写段落的 3px 左边框是语义性的说话人标识，不是装饰
- **Don't** 使用 bounce、elastic 或 spring 动画曲线。面试场景需要的是沉稳，不是活泼
- **Don't** 在面试进行中弹出任何模态对话框。PRODUCT.md 要求"不出现意外弹窗"——用内联展开、抽屉或 toast 替代
- **Don't** 创建看起来像"企业后台"的灰色按钮墙或密集工具栏。PRODUCT.md 将 ERP/OA 列为首要反面参考
- **Don't** 在任何元素上使用 `background-clip: text` + 渐变。文字用单一实色
- **Don't** 让任何文字超过 16px。这是一个密集信息工具，不是落地页
- **Don't** 使用 em dash（—）。用逗号、冒号、分号或句号
