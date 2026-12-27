# draft-flow

从 imba97 的公开项目和博客中寻找话题，写成带配图的公众号文章，送进微信草稿箱，由本人决定是否发布。

**当前进度**　已支持在线选题、两场万事屋圆桌、仓库查证、写作大纲、分阶段续跑、写作、审核、程序配图、本地预览、修稿和新建微信草稿。已接入[创作数据仓库](content-hub/design/data-repository.md)，支持 GitHub Actions 手动及定时触发，入稿后自动发布创作记录。更新微信原稿尚未接入。

[内容中枢](content-hub/README.md)汇集了作者偏好、写作规则、选题模板、提示词、万事屋配置和项目设计文档。

## 本地开发

使用 Node.js 22.14 或更高版本，pnpm 版本由 `package.json` 指定。在项目根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm dev --help
```

`pnpm check` 依次运行 TypeScript 类型检查、ESLint 和 Vitest，无需真实凭据。可单独执行 `pnpm typecheck`、`pnpm lint` 或 `pnpm test`。用 `pnpm lint:fix` 自动修复代码风格，`pnpm test:watch` 监听文件变化并重跑测试。

安装依赖时，`prepare` 通过 simple-git-hooks 初始化 `pre-commit`。提交前，nano-staged 对暂存的脚本、JSON 和 Markdown 文件执行 `eslint --cache --fix`，规则见 [ESLint 配置](eslint.config.ts)。修改钩子配置后可执行 `pnpm run prepare` 重新安装。

按[分组配置说明](content-hub/design/environment.md)准备需要的环境变量，再运行以下命令。

```sh
pnpm exec ix env profile status --offline
pnpm dev doctor
pnpm dev doctor ai
```

`doctor` 默认检查全部分组，指定 `data`、`ai`、`wechat` 或 `ssh` 时只读取该组。进程环境变量优先于本地文件。命令只检查字段是否填写，缺项时返回非零退出码，不输出凭据或请求外部服务。

数据仓库令牌 `DRAFT_FLOW_DATA_TOKEN` 放在项目根目录的 `.env` 中，格式见 [`.env.example`](.env.example)。用 `pnpm dev doctor data` 单独检查。当前本地试写和微信投递均无需该令牌。

## 在本地试写

先在 `.env.ai` 中填写 `AI_TEXT_PROVIDER`、`AI_TEXT_MODEL` 和 `AI_API_KEY`。预览会将候选摘要、相关公开原文、创作要求和稿件交给文本模型，产生调用费用。请勿在指令中填写私密信息。本地预览无需微信、SSH 或生图凭据。

```sh
pnpm dev preview --topic flash-debug
pnpm dev preview --topic https://imba97.com/post/809 --instruction "直接改编原文，保留当时的语气"
pnpm dev preview --topic https://github.com/hobo-rs/hobo --instruction "Hobo 主要解决 AI 工作台开始开发前的环境部署问题"
```

每条命令单独运行一次。省略 `--topic` 由编辑从候选中选择。没有合适的选题时留下选题理由并结束。加上 `--no-roundtable` 可以跳过讨论，仍会运行独立审核。圆桌发言只提供编辑建议，只有通过审核的连续原话才可能作为文末彩蛋。

传入 GitHub 公开仓库的 HTTPS 根链接时，直接读取默认分支 README，无需项目索引或个人动态收录。先尝试 `README.md`，失败后通过 GitHub API 读取仓库的默认说明文件。两处均无法读取时停止，不换选题。选题与写稿使用同一份经过清理的材料，单份初始材料最多保留前 6500 个字符。用 `--instruction` 补充作者确认的项目定位，编辑和审核都会看到。

自动关联的仓库同样支持 GitHub API 回退。项目 README 不可用时暂缓本次写作。编辑从公开目录中选择文档、测试、源码或发布记录，根据材料规划大纲和[目标篇幅](content-hub/writing/lengths.json)。主要用法不清时补查，有疑问的旁支留在内部记录。研究、大纲、正文和证据各自按问题选取相关原文片段，独立审核仍读取完整的本地来源。首轮直接审初稿，只有收到修订意见才再次改写。两场圆桌照常进行，读稿时只传章节节选和图题。

本地试写可以通过进程环境变量 `PUBLIC_GITHUB_TOKEN` 为 GitHub 公开接口提供凭据，Actions 已传入运行令牌。遭遇限流时，可在 `metrics.json` 的阶段警告中查看状态码和接口提供的额度重置时间。后续需要补查且此前没能获取仓库目录时，程序会再次尝试读取，已锁定的提交保持不变。

正文可以穿插多张[原始截图和技术图](content-hub/design/graphics.md#正文配图来源)。Markdown、预览和微信按同一顺序放图。上传前核对原图摘要、列表和图位，微信回读时逐项比较列表内容、起始编号和图片顺序。

打开命令打印的 `out/<本次目录>/preview.html` 即可阅读。通过顶部导航在文章、万事屋和审核之间切换。除 ci-kit 的线上圆桌横幅和延伸阅读链接外，可以离线阅读。输出目录已从 Git 排除。

| 文件 | 内容 |
| --- | --- |
| `wechat.html` | 审核通过后生成，按 390 像素宽度预览微信投递排版，使用本地图片，最终效果以客户端为准 |
| `article.md`、`article.json` | 正文和用于继续修订的结构化稿件 |
| `roundtable/index.md` | 本次讨论合辑，两个场次还各有 Markdown 和原始记录 |
| `images/`、`images.json` | 封面和必要的正文图，保留原文截图、技术图 SVG、PNG、底图文件名、绘图方式与尺寸 |
| `sources.json`、`draft.json` | 本次取用的原文节选、编辑修订前的稿件 |
| `research*.json`、`outline.json` | 研究问题、所选文件、文章类型、分段预算和使用的材料编号 |
| `metrics.json` | 阶段用时、正文统计、资料数量、调用次数和模型返回的 Token 用量。缺少用量的失败请求和服务内部重试不计入 Token |
| `options.json`、`checkpoints/` | 本地续跑所用参数和已完成的阶段结果，包含公开素材和稿件，不入库 |
| `pipeline/` | ci-kit 创作步骤、已完成的审核批次和运行报告。只保存在当次输出目录，不进入公开归档 |
| `article-round-1.json` 等 | 每轮提交审核的稿件，按实际轮数保存 |
| `review.json` | 每轮问题编号、级别、依据、改法、解决记录、核心素材缺口和通过结果 |

编辑和审核最多进行三轮，依次为全面审核、修订复核、最终核对。只有建议时直接通过。前两轮存在阻断或修订项时，编辑根据报告改稿。第三轮只要没有阻断项即可通过，未采纳的意见仍可在预览中查看。核心素材不足或审核中断会提前停止。未通过时本地预览保留，命令以非零状态退出。详见[问题分级和停止条件](content-hub/review/checklist.md#退回修订与停止条件)。

### 恢复中断任务

```sh
pnpm dev preview --resume out/中断的目录名
```

续跑时逐个检查已保存阶段的版本、名称、内容摘要和数据结构。旧版无版本号文件只检查结构。检查点损坏时停止，请检查对应文件或另开任务。沿用原任务设置和已完成的阶段，仅重新执行未完成的部分。已完成审核和排版或有微信投递记录的目录不能覆盖。不要并发操作同一目录。材料不足而暂缓的选题需等有新材料时重新发起。

当某一批审核请求发出后没有拿到可用结果，普通续跑会保留已完成的批次并停止。先核对模型服务的调用记录。如果接受未完成批次可能再次计费，按提示指定轮次。以下命令只授权本次续跑重发第 2 轮未完成的批次。

```sh
pnpm dev preview --resume out/中断的目录名 --retry-review 2
```

选题、研究、拟纲、写稿或修订的请求中断时，命令可能提示 `--retry-step` 和一个标识。核对用量后，如接受该步骤再次计费，可运行 `pnpm dev preview --resume out/中断的目录名 --retry-step 本次提示的标识`。该标识只授权一次重试。以上两个重试选项不能同时使用。

### 修订本地稿件

将示例中的目录换成上次命令输出的目录。修订读取 `article.json` 和 `sources.json`，不会读取手工改动的 `article.md`。跳过选题和素材圆桌，保留原目录，另存新的预览。继承已完成的审核轮次。每篇最多完成三轮，中断的调用不算完成一轮。

```sh
pnpm dev preview --revise out/原目录名 --instruction "精简开头，保留上报示例和图"
```

[写作约束](content-hub/writing/rules.md)由编辑和审核共用。[各阶段提示词](content-hub/prompts)与[万事屋配置](content-hub/roundtable/desk)可分别调整。当前用程序绘制封面和正文技术图。流程图、单向架构图、并列对比图各有[四套模板](content-hub/design/graphics.md#正文图模板)，另有分支图展示多输入、汇合和多输出。程序自动选版、生成 SVG 并导出 PNG。Windows 使用微软雅黑，macOS 使用苹方，Linux 请安装 Noto Sans CJK SC。Seedream 仍在规划中。

### 存入微信公众号草稿箱

确认预览内容和配图后，使用本次预览的目录名执行以下命令。需要安装 OpenSSH 客户端，并配好 `.env.wechat`、`.env.ssh` 和公众号 IP 白名单。

```sh
pnpm dev deliver out/本次目录名
```

`deliver` 只新建单篇草稿，不会群发、发布或覆盖已有草稿。它核对最后一轮审核记录与结构化稿件，旧预览缺少校验值时请先用 `preview --revise` 重新审核。正文来自 `article.json`，上传的图片来自 `images/`。微信公众号的「阅读原文」指向第一条来源。

程序用 `ssh -W` 将微信 API 请求转发到白名单出口。遇到同名草稿会停止。封面会占用一个永久图片素材名额，正文图单独上传。新建后回读核对标题、署名、正文和图片，结果保存在本地 `wechat.json`，不含微信媒体编号。若记录为 `pending` 或 `created`，请先核对公众号草稿箱，避免重复投递。

## GitHub Actions

在 [Draft Flow](https://github.com/imba97/draft-flow/actions/workflows/draft-flow.yml) 选择 main，点击 Run workflow。仅允许 imba97 手动运行。仓库的 Actions Secret `INITX_ENV_TOKEN` 需要能读取私有仓库 `imba97/env`。请勿在手动输入里填写凭据、私人修改意见或内部资料。

| mode | 用途 |
| --- | --- |
| `create` | 预检微信，自动选题或按 topic 指定的项目、博客编号或仓库链接创作一篇，审核通过后送入草稿箱并回读记账 |
| `issues` | 从数据仓库收录作者 Issue，写入选题后回复文件链接并关闭 |
| `release` | 在 topic 填文章编号，如 `DF-001`，从原运行 7 天内的有效附件补发 Release，不调用 AI 或微信 |
| `confirm-empty` | 作者核对草稿箱并确认缺稿后，在 topic 填文章编号和原运行编号，如 `DF-001/12345`。程序再次查重，确认无同名稿后只解除待核对状态，不重发 |
| `resume` | 预检通过后解除暂停。如有未核实的投递，优先核对上次结果，本次不再创作 |

首次运行从空台账开始。每次只推进一项任务。微信只读预检取一条不含正文的记录。图片上传完成后，先把包含封面和正文图顺序校验值的待核对记录写入数据仓库，再查重、新建草稿，回读成功后才写入文章台账。结果不明时保留记录，后续创作会先核对微信，无法确认时停止并由作者检查。禁止直接清空投递状态。

确认微信草稿并写入台账后，每篇自动在 [Releases](https://github.com/imba97/draft-flow/releases) 发布一份[创作记录](content-hub/design/operations.md#创作记录-release)，包括选题、摘要、字数、配图、模型用量、逐轮审核结果、两场圆桌发言和公开引用。不会公开文章正文或成品图，也不会群发公众号文章。

发布使用 Actions 自带令牌，无需新增 Secret。若只有「发布创作记录」失败，在 7 天内点击 **Re-run failed jobs**，单独重试归档。附件仍在时也可手动运行 `release`。附件过期或未上传时不能自动补发。如果入稿后在写入台账前中断，恢复时只补记能核实的信息，不补写缺失的圆桌发言。

推送到 main 或发起 PR 时，[Checks](.github/workflows/check.yml) 独立运行 `pnpm check`。日常工作流安装生产依赖并检查运行入口，仅创作任务安装中文字体。Actions 运行摘要列出已执行的阶段和用量，缺少模型用量时统计可能偏低。

### 定时运行

按北京时间安排下列任务，和手动运行共用一个并发组。GitHub Actions 实际启动时间可能有延迟。

| 时间 | mode | 任务 |
| --- | --- | --- |
| 每周二、周六 09:00 | `create` | 有候选时最多创作一篇，审核通过后入稿 |

## 当前创作流程

[数据仓库](https://github.com/imba97/draft-flow-data/issues/new)在作者创建、编辑或重新打开 Issue 时自动收录灵感。只回复和关闭已收录的 Issue，不调用 AI 和微信。主仓库保留手动 `issues` 补同步，每周安排两次自动创作。创作前先按博客与仓库来源排除已写内容，再由 AI 从剩余在线素材和作者灵感中选一个角度，也可放弃本轮。手动指定主题也不能绕过去重。旧稿和 AI 选题不进入下次创作。

远程工作流在核心材料不足或新稿未通过审核时丢弃失败稿，若有关联的作者灵感则写入反馈，等有相关新素材再[重新评选](content-hub/design/topic-pool.md#审核失败后再选)。GitHub 不保留生成的文章，包括初稿、修订稿、定稿和 HTML 预览。

封面和正文成品图只上传到微信公众号素材库。GitHub 仅保留底图等可复用的[创作素材](content-hub/design/graphics.md#图片存放与复用)，归档不附带成品图片。

自动触发和手动触发共用[同一套创作流程](content-hub/design/operations.md#运行入口)。调用 AI 前先[检查出口服务器和微信草稿接口](content-hub/design/operations.md#创作前检查)，不可用时跳过本次创作。审核和排版检查通过后，自动将成稿写入微信草稿箱，回读核对成功后记账。无需提前确认，不另发成稿通知。作者自行管理微信草稿箱，在微信端预览、修改和发布。程序不统计草稿数量，积压不影响创作频率。

明确的权限或配置错误会立即[暂停自动创作](content-hub/design/operations.md#暂停与人工恢复)。临时故障按投递结果计数，同一次运行内的重试合计一次，连续三次失败后暂停。修复后由作者手动恢复。

```mermaid
flowchart TD
    A["每周两次定时创作"] --> AA{"自动创作已暂停吗？"}
    AA -->|是| N["跳过 AI 调用"]
    AA -->|否| B{"有新输入或待完成的创作任务吗？"}
    B -->|没有| N
    B -->|有| T{"出口服务器和微信接口可用吗？"}
    T -->|暂时不可用| N
    T -->|权限或配置错误| AB["暂停自动创作，等待人工恢复"]
    T -->|是| C["找出没写过的角度"]
    M["手动触发创作，可指定主题"] --> B
    H["draft-flow-data · 作者灵感与来源去重"] --> C
    C --> D["万事屋吐槽素材，编辑选题"]
    D -->|没有合适的话题| E["说明原因，本次结束"]
    D -->|选中一个话题| F["读原文和源码，写初稿与配图方案"]
    F --> G["万事屋读稿，编辑修订"]
    G --> O{"事实与文风审核"}
    O -->|通过| I["程序绘图，生成封面"]
    O -->|可修订且未满三轮| P["补查事实或局部改写"]
    P --> O
    O -->|核心素材不足或三轮未通过| Q["停止投递，丢弃失败稿并记录建议"]
    I --> J{"手机排版和投递检查通过吗？"}
    J -->|否| K["停止投递，记录原因"]
    J -->|是| L["上传图片，登记待核对记录，新建微信草稿"]
    L -->|回读核对成功| H
    L -->|可重试且确认未写入| V{"还有重试次数吗？"}
    V -->|有| L
    L -->|权限或配置错误| AB
    V -->|用尽| W["丢弃本次稿件，计一次失败"]
    W -->|连续三次| AB
    W -->|未满三次| AC["下次预检通过后重新创作"]
    L -->|结果不明| X["暂停重发，先核对微信"]
```

### 写什么

| 方向 | 从哪里入手 |
| --- | --- |
| 项目介绍 | 先讲遇到的麻烦，再演示自己写的工具怎么解决它 |
| 开发故事 | 从一次失败尝试、设计取舍或意外发现展开 |
| 技术拆解 | 顺着一次请求或一段代码讲清楚一个机制 |
| 个人感悟 | 直接改编自己的博客，保留原文的时间背景和语气 |
| 阶段回顾 | 把不同时期的博客和项目放在一起，梳理想法的变化 |

例如，[《一个随时启动的日志收集工具》](https://imba97.com/post/821)提到了平时不需要的日志，排查问题时又嫌不够。可以从这个矛盾切入，写一篇《平时用不上的日志，出问题的时候又嫌少》。

编辑根据 [Flash Debug 架构页](https://projects.imba97.dev/zh/projects/flash-debug/architecture)和 [README](https://github.com/flash-debug-js/flash-debug) 核对实现，配一张从设备上报、经过公网隧道到本地查看日志的流程图。以后再写这个项目，可以单独讲调试方式的变化，前提是有新材料支持。

### 做到哪一步

- 一次最多写一篇。没有合适的题目就正常结束，采集失败要单独报错。
- 万事屋在选题和成稿时各聊一次。偶尔把有趣的几句放在文末，正文始终以作者自己的口吻讲述。
- 封面在固定底图上用代码叠加文字。正文可用原文截图或程序绘制的技术图。
- 本地可手动修稿，投递仅新建草稿，公众号发布由作者决定。
- 代码仓库维护程序、约束和模板。[数据仓库](content-hub/design/data-repository.md)只保留作者灵感、已写来源指纹、编号和投递状态。微信回读成功后才记录已写来源。

## 方案与实施顺序

[后续问题与推荐方案](content-hub/design/decisions.md)汇总了日常取舍、实施顺序和需要作者确认的事项。[写作偏好如何更新](content-hub/writing/style-learning.md)说明如何从新博客和重复修改中提炼建议。

1. [创作流程与约束边界](content-hub/design/pipeline.md)　先细化个人口吻、选题、事实和配图规则，用项目介绍与博客改编各试写一篇。
2. [配图适配器](content-hub/design/graphics.md)　按用途匹配绘图工具，用手机预览验收正文、图注和封面，再验证修稿能保留未改动的内容。
3. [GitHub Actions 与台账](content-hub/design/operations.md)　已接入微信和数据仓库，后续再验证原稿更新。
4. [风格回顾](content-hub/writing/style-learning.md)　按文章类型归纳观察，作者确认后再更新长期规则。

## 配置入口

[环境变量分组与 initx env](content-hub/design/environment.md) 说明了如何按需加载四组独立配置。模板分别为[数据仓库](.env.example)、 [AI](.env.ai.example)、[个人公众号](.env.wechat.example) 和 [SSH 隧道](.env.ssh.example)。

## 开源协议

[MIT](LICENSE) © 2026 [imba97](https://github.com/imba97)
