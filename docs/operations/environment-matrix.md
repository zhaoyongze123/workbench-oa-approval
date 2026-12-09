# 环境配置矩阵

同一套业务源码通过 `OA_ENV` 区分运行环境。`staging` 与 `production` 属于**加固层级**：禁止开发身份、演示数据与测试请求头。

## 核心差异

| 维度 | development | staging | production |
| --- | --- | --- | --- |
| `OA_ENV` | `development`（默认） | `staging` | `production` |
| `NODE_ENV` | 非 `production` | **必须** `production` | **必须** `production` |
| 身份来源 | 开发身份或 Workbench | 仅 Workbench | 仅 Workbench |
| `OA_DEV_AUTH` | 允许 | 启动即失败 | 启动即失败 |
| `OA_SEED_DEMO` | 允许 | 启动即失败 | 启动即失败 |
| `x-dev-user-id` 等测试头 | 生效 | 服务端剥离 | 服务端剥离 |
| 数据库 | 本地文件或临时库 | 独立持久化卷 | 独立持久化卷（绝对路径） |
| 附件 / 备份目录 | 随数据库目录或临时目录 | 持久化卷 | 持久化卷 |
| Workbench 应用 | 可用占位配置 | 预发布应用与凭证 | 生产应用与凭证 |
| 真实管理员 | 可选 | 建议配置 | **必须** `OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS` |
| 源站访问控制 | 默认不限制 | **必须**允许列表或显式关闭 | **必须**允许列表或显式关闭 |
| 日志格式 | `text` / `debug` | `json` / `info` | `json` / `info` |
| 限流 | 默认关闭 | 默认 600 次/分钟 | 默认 600 次/分钟 |
| 请求超时 | 默认关闭 | 默认 30 秒 | 默认 30 秒 |
| 镜像来源 | 本地构建 | GHCR 标签 | GHCR 标签 |
| 端口绑定 | 本机 | 网关可达地址 | 网关可达地址 |

## 关键变量说明

| 变量 | 说明 |
| --- | --- |
| `OA_ENV` | 部署层级；未设置时按 `NODE_ENV` 推导 |
| `OA_DB_PATH` | SQLite 路径；加固层级必须是绝对路径且不可为 `:memory:` |
| `OA_UPLOAD_DIR` / `OA_BACKUP_DIR` | 附件与备份目录；未设置时分别派生为数据库同级的 `oa-uploads`、`oa-backups` |
| `OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS` | 真实管理员的 Workbench 用户 ID（逗号分隔），**禁止使用演示账号** |
| `OA_SOURCE_ALLOWLIST` | 允许访问的网关源站地址（IPv4 CIDR 或 IPv6 精确地址）；回环地址始终放行 |
| `OA_SOURCE_ALLOWLIST_DISABLED` | 显式关闭源站限制（仅在网络层已隔离时使用） |
| `OA_TRUST_PROXY` | 是否信任 `X-Forwarded-For`；**只影响日志与限流取值**，源站校验始终使用真实连接地址 |
| `WORKBENCH_CLIENT_ID_FILE` / `WORKBENCH_CLIENT_SECRET_FILE` | 通过只读 secret 文件注入凭证，避免密钥进入环境变量与进程信息 |
| `OA_LOG_LEVEL` / `OA_LOG_FORMAT` | 日志级别与格式 |
| `OA_REQUEST_TIMEOUT_MS` / `OA_RATE_LIMIT_MAX` / `OA_RATE_LIMIT_WINDOW_MS` | 请求超时与限流 |

## 数据隔离要求

- 预发布与生产必须使用**不同的数据库、附件目录、备份目录与 Workbench 应用**，禁止复用生产数据。
- 生产数据库**不得**使用演示数据初始化；生产初始化只有「真实管理员 + 平台用户同步」路径。
- 凭证必须成对配置（client id + secret），任一项可由对应 `*_FILE` 提供；错误信息不包含密钥内容。
