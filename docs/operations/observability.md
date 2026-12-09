# 可观测性与健康检查

## 日志

加固层级默认输出**结构化 JSON**（`OA_LOG_FORMAT=json`、`OA_LOG_LEVEL=info`），开发层级默认文本格式。

字段：

| 字段 | 含义 |
| --- | --- |
| `timestamp` | ISO 时间戳 |
| `level` | `debug` / `info` / `warn` / `error` |
| `context` | 产生日志的模块（`Bootstrap` / `Nest` / 各服务 Logger） |
| `message` | 消息 |
| `fields` | 结构化附加字段 |

请求日志（`message: "request"`）字段：`requestId`、`method`、`path`、`status`、`durationMs`、`ip`。

- 每个请求都会返回 `X-Request-Id`；若网关传入合法 `x-request-id` 则沿用，否则生成。
- **不记录请求体与响应体**，避免敏感数据落盘。
- 键名命中 `authorization`、`cookie`、`secret`、`token`、`password`、`credential`、`api-key`、`assertion`、`signature` 等模式的字段会被替换为 `[redacted]`。
- 健康检查与静态资源请求默认以 `debug` 级别记录，避免噪声。

容器日志由 `json-file` 驱动轮转（10m × 5），可直接对接日志采集器。

## 健康检查

| 端点 | 语义 | 失败表现 |
| --- | --- | --- |
| `GET /api/health/live` | 进程存活，**不触碰数据库** | 进程不可用 |
| `GET /api/health/ready` | 就绪，含数据库探活 | 数据库异常时返回 503 |

返回字段：`status`、`tier`（部署层级）、`version`、`commit`、`buildTime`、`uptimeSeconds`；`ready` 额外返回 `checks.database`。

编排与网关建议使用 `ready` 作为流量开关，`live` 作为重启判据。

## 运行状态

管理员可通过 `GET /api/admin/system/status` 查看：版本、Node 版本、运行时长、Workbench 应用 ID、最近同步时间、用户/模板/审批单/附件数量。

## 告警建议（需在目标环境落地）

| 指标 | 建议阈值 |
| --- | --- |
| `/api/health/ready` 连续失败 | 连续 3 次即告警 |
| 5xx 比例 | 5 分钟内 > 1% |
| 限流触发（429） | 持续出现即排查异常调用方 |
| 数据卷使用率 | > 80% 预警，> 90% 严重 |
| 最近备份时间 | 超过保留策略周期未备份即告警 |
| 进程重启次数 | 短时间内多次重启即告警 |

## 未验证范围

- 告警阈值与采集链路**尚未在真实环境配置**，本节为建议值。
- 未接入指标（Prometheus 等），当前仅提供日志与健康端点。
