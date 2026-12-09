# 生产运维文档（Production Operations）

本目录面向「可正式部署、持续维护」的生产运行模式，覆盖环境配置、部署、升级回滚、备份恢复、可观测性、Workbench 生产发布、真实环境验收与故障处置。

## 适用范围与硬约束

- **同一套业务源码**，通过配置区分运行环境：`OA_ENV`（development / staging / production）。
- **单机 Docker Compose + 外部网关终止 TLS**：网关负责 HTTPS 与域名，OA 只监听受限地址并只放行网关源站。
- **单实例部署**：SQLite、内存限流与本地附件存储都不支持多副本，禁止水平扩容。
- **不引入微服务或 Kubernetes**，复用现有 Docker Compose、GitHub Actions 与 Workbench SDK。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [environment-matrix.md](./environment-matrix.md) | 三层环境的配置、身份、端口、数据库、附件与 Workbench 凭证差异 |
| [deployment.md](./deployment.md) | 生产部署手册（主机准备、配置预检、启动、验证、网关接入） |
| [upgrade-and-rollback.md](./upgrade-and-rollback.md) | 升级、数据库迁移与异常回滚 |
| [backup-and-restore.md](./backup-and-restore.md) | 一致性备份、保留期、恢复步骤与演练 |
| [observability.md](./observability.md) | 结构化日志、健康检查、运行状态与告警建议 |
| [workbench-production-release.md](./workbench-production-release.md) | 应用包、OpenAPI 契约与 Skill 的生产发布 |
| [production-acceptance-checklist.md](./production-acceptance-checklist.md) | 真实环境逐项验收清单 |
| [incident-runbook.md](./incident-runbook.md) | 常见故障与定位步骤 |

## 标准作业路径

```sh
# 1. 配置预检（容器内执行，使用与运行时完全相同的校验逻辑）
docker run --rm --env-file .env ghcr.io/zhaoyongze123/workbench-oa-approval:<tag> \
  node scripts/preflight-check.mjs

# 2. 启动
docker compose -f docker-compose.production.yml up -d

# 3. 部署后冒烟
node scripts/smoke-check.mjs --base-url https://<生产域名> --expect-tier production
```

## 验证分层（必须如实区分）

| 层级 | 含义 | 本轮状态 |
| --- | --- | --- |
| 本地开发/演示 | `OA_DEV_AUTH=true` 模拟身份 + 演示数据 | 已验证（3108 演示环境） |
| 静态校验 | `docker compose config`、配置预检、脚本单元验证 | 已验证 |
| 容器运行时 | 镜像构建、容器启动、卷挂载、只读根文件系统 | **未验证**（本机 Docker daemon 不可用） |
| 真实平台 | 真实 Workbench 网关、SSO、契约/Skill 发布、真实管理员 | **未验证**（需目标环境） |

> CI 通过、静态校验通过都**不等于**生产验收通过。任何未在真实环境验证的项必须保持「未验证」状态。
