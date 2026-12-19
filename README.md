# draft-flow

一个喜欢折腾的开发者的个人记录。每周两次，GitHub Actions 从 imba97 的公开项目和博客中寻找话题，写成带配图的公众号文章，送进微信草稿箱，由本人决定是否发布。

**当前进度**　TypeScript 工程、命令行入口和离线配置检查已就绪。文章生成、微信投递和定时工作流仍在设计阶段。

## 本地开发

使用 Node.js 22.14 或更高版本，pnpm 版本由 `package.json` 指定。在项目根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm dev --help
```

`pnpm check` 依次运行 TypeScript 类型检查、ESLint 和 Vitest，无需真实凭据。可单独执行 `pnpm typecheck`、`pnpm lint` 或 `pnpm test`。用 `pnpm lint:fix` 自动修复代码风格，`pnpm test:watch` 监听文件变化并重跑测试。

安装依赖时，`prepare` 通过 simple-git-hooks 初始化 `pre-commit`。提交前，nano-staged 对暂存的脚本、JSON 和 Markdown 文件执行 `eslint --cache --fix`，规则见 [ESLint 配置](eslint.config.ts)。修改钩子配置后可执行 `pnpm run prepare` 重新安装。

按[分组配置说明](ai-docs/design-docs/content-pipeline/environment.md)准备需要的环境变量，再运行以下命令。

```sh
pnpm exec ix env profile status --offline
pnpm dev doctor
pnpm dev doctor ai
```

`doctor` 默认检查全部分组，指定 `ai`、`wechat` 或 `ssh` 时只读取该组。进程环境变量优先于本地文件。命令只检查字段是否填写，缺项时返回非零退出码，不输出凭据或请求外部服务。

## 一篇文章是怎么来的

```mermaid
flowchart TD
    A["每周两次 / 手动指定主题"] --> B["在线读取博客、项目索引和 GitHub 动态"]
    H["GitHub Issue · 已写文章"] --> C
    B --> C["找出没写过的角度"]
    C --> D["万事屋吐槽素材，编辑选题"]
    D -->|没有合适的话题| E["说明原因，本次结束"]
    D -->|选中一个话题| F["读原文和源码，写初稿与配图方案"]
    F --> G["万事屋读稿，编辑修订"]
    R["手动指定原稿和修改意见"] --> S["核对微信原稿，按意见局部修改"]
    S --> G
    G --> I["核对事实，程序绘图，生成封面"]
    I --> J["检查手机预览"]
    J -->|仅预览| K["输出预览和审核结果"]
    J -->|通过且允许写入| L["新建或更新微信草稿"]
    L -->|微信确认成功| H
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
- 技术图用程序绘制。封面和确有必要的插画可调用 Seedream，感悟文章允许没有正文配图。
- 支持手动修稿，更新同一篇微信草稿。所有流程都停在草稿箱。
- 仓库维护程序、约束和模板。素材在线读取，写过什么记在一个 Issue 里，中间产物短期保留。

## 方案与实施顺序

1. [创作流程与约束边界](ai-docs/design-docs/content-pipeline/pipeline.md)　先细化个人口吻、选题、事实和配图规则，用项目介绍与博客改编各试写一篇。
2. [配图适配器](ai-docs/design-docs/content-pipeline/graphics.md)　按用途匹配绘图工具，用手机预览验收正文、图注和封面，再验证修稿能保留未改动的内容。
3. [GitHub Actions 与台账](ai-docs/design-docs/content-pipeline/operations.md)　接入微信和 Issue，验证定时运行、手动修稿与重复运行。

## 配置入口

[环境变量分组与 initx env](ai-docs/design-docs/content-pipeline/environment.md) 说明了如何按需加载三组独立配置。模板分别为 [AI](.env.ai.example)、[个人公众号](.env.wechat.example) 和 [SSH 隧道](.env.ssh.example)。

## 开源协议

[MIT](LICENSE) © 2026 [imba97](https://github.com/imba97)
