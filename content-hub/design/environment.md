# 环境变量分组与 initx env

[整体方案](../../README.md) · [运行与台账](operations.md)

按用途拆分，每个可复用的本地文件对应一个独立的 initx env store。新项目只取需要的那一组。

| 分组 | 本地文件或注入方式 | Store | 使用者 |
| --- | --- | --- | --- |
| AI | [`.env.ai`](../../.env.ai.example) | `ai` | 需要文本生成或图像生成的项目 |
| 个人公众号 | [`.env.wechat`](../../.env.wechat.example) | `wechat-imba97` | 读取原稿、上传图片、创建或更新微信草稿 |
| 微信出口 SSH | [`.env.ssh`](../../.env.ssh.example)，密钥用 `ix env file` 管理 | `draft-flow-ssh` | 仅用于建立到微信 API 的隧道 |
| GitHub 仓库 | 读取代码与写入数据分别授权，写入仅针对 `imba97/draft-flow-data` | 无 | 查询公开仓库、维护[选题池和文章台账](data-repository.md) |
| 配置仓库访问 | Actions Secret 或本机会话的 `INITX_ENV_TOKEN` | 无 | 仅供 initx env 读取 `imba97/env` |

不再维护汇总所有凭据的根 `.env`。每个变量只归一组，重复定义时报出变量名和来源，不打印值。运行频率、来源白名单、台账编号、配图预算和开关等非敏感设置进项目配置。每次的主题和修改意见走工作流输入。

## AI 共享约定

| 用途 | 变量 | 读取方式 |
| --- | --- | --- |
| 文本生成 | `AI_TEXT_PROVIDER`、`AI_TEXT_MODEL`、`AI_API_KEY` | 兼容 `@ci-kit/ai` 的原生变量。具体文本模型待选 |
| 图像生成 | `AI_IMAGE_PROVIDER`、`AI_IMAGE_MODEL` | 使用 `seedream` 和 `doubao-seedream-5-5-261028` |
| 火山方舟鉴权 | `VOLCENGINE_ARK_ACCESS_KEY`、`VOLCENGINE_ARK_SECRET_KEY` | AK 和 SK 成对配置，仅传给方舟鉴权模块 |

`.env.ai` 只保存跨项目共用的服务商、模型和凭据。各项目按需读取对应的变量，业务开关、提示词和调用参数由项目自行管理。文本生成和程序制图无需读取方舟 AK/SK。

Seedream 适配器负责处理运行时鉴权，详见[生图请求与验证条件](graphics.md#seedream-生图请求)。共享配置中不保存临时凭据。

## 配置仓库

项目根目录的 [initx-env.config.ts](../../initx-env.config.ts) 指向 GitHub 私有仓库 `imba97/env` 的 `main` 分支和 `stores` 目录。该文件只保存仓库定位信息。进入项目目录执行 `ix env profile status --offline` 可检查匹配到的配置。

### 本地管理

项目已包含 `initx` 和 `@initx-plugin/env`。安装依赖、配置好仓库访问权限后，在根目录按需拉取。只需要 AI 配置的项目执行第一条即可。

```sh
pnpm exec ix env pull ai --to .env.ai
pnpm exec ix env pull wechat-imba97 --to .env.wechat
pnpm exec ix env pull draft-flow-ssh --to .env.ssh
```

本地修改后用 `pnpm dev doctor` 检查字段是否齐全。以下维护命令会直接写入共享仓库，只执行需要同步的分组。SSH 组保留现有文件引用。流水线不执行推送。

```sh
pnpm exec ix env push ai --from .env.ai
pnpm exec ix env push wechat-imba97 --from .env.wechat
pnpm exec ix env push draft-flow-ssh --from .env.ssh
```

### SSH 密钥

`draft-flow-ssh` 中的以下三项均为 UTF-8 文件引用，注入时得到 OpenSSH 文件内容。

| 变量 | 文件 ID | 用途 |
| --- | --- | --- |
| `SSH_PRIVATE_KEY` | `ssh-private-key` | 客户端身份，临时落盘权限 `0600` |
| `SSH_PUBLIC_KEY` | `ssh-public-key` | 安装到服务器的专用转发账户 |
| `SSH_KNOWN_HOSTS` | `known_hosts` | 用已核实的服务器主机公钥校验 SSH 连接 |

可用 `ix env file check draft-flow-ssh` 检查引用与文件完整性。本地 `.env.ssh` 保存展开后的内容和连接参数，须限制文件访问权限。仓库读者能读取原始私钥。部署时应禁用交互会话，并在服务器侧将专用账户限制为到 `api.weixin.qq.com:443` 的本地端口转发。

连接参数为 `SSH_HOST`、`SSH_PORT`、`SSH_USERNAME`。CI 启用前需确保这三项也已配置。迁移时从可信渠道核对新主机公钥，更新项目根目录的 `known_hosts` 文件和 `.env.ssh` 中的 `SSH_KNOWN_HOSTS`，再执行以下命令同步主机公钥。

```sh
ix env file add draft-flow-ssh SSH_KNOWN_HOSTS --file known_hosts --as known_hosts --encoding utf8 --mode 600
ix env file check draft-flow-ssh
```

### Actions 按阶段加载

CI 用 `ix env run` 按需加载。下列脚本名为预定接口。各阶段仅在前一步成功后执行，[创作前检查](operations.md#创作前检查)失败就跳过后续步骤。`with-tunnel` 只在微信读写时启动隧道，连接就绪后从子进程环境移除密钥内容，再执行微信命令。读回原稿后只把必要的稿件内容交给创作阶段。

```sh
pnpm exec ix env run draft-flow-ssh --config initx-env.config.ts -- pnpm run with-tunnel -- pnpm exec ix env run wechat-imba97 --config initx-env.config.ts -- pnpm run preflight &&
pnpm exec ix env run ai --config initx-env.config.ts -- pnpm run compose &&
pnpm exec ix env run draft-flow-ssh --config initx-env.config.ts -- pnpm run with-tunnel -- pnpm exec ix env run wechat-imba97 --config initx-env.config.ts -- pnpm run deliver
```

- 仅在相应步骤提供 `INITX_ENV_TOKEN`，业务代码按白名单向各模块传递必要字段。预检和投递分别加载 SSH 和公众号组，创作阶段只加载 AI 组。
- CI 使用仅可读取配置仓库的凭据。**同一仓库内的 store 分组只方便复用，仓库读取权限仍覆盖整个仓库。** 仅向可信项目提供访问权限，避免在外部 PR 中注入。
- 确认配置仓库为私有且访问范围合适。initx env 的常规变量会进入配置仓库历史，密钥泄露时应轮换。项目仅提交空值模板和非敏感默认值。
- 实际文件由 [Git 忽略规则](../../.gitignore) 排除。日志、Issue、模型上下文和运行产物禁止包含配置文件、访问令牌或凭据。上传产物使用明确的文件清单。
