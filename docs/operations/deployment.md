# 生产部署手册

目标形态：**单机 Docker Compose + 外部网关终止 TLS**。

## 1. 前置条件

- Linux 主机，已安装 Docker Engine 与 Docker Compose v2。
- 外部网关（Workbench 网关或反向代理）已具备域名与证书，能将流量转发到本机 `3108`。
- 已获得生产 Workbench 应用信息：`WORKBENCH_URL`、`WORKBENCH_API_AUDIENCE`、`WORKBENCH_APPLICATION_ID`、issuer 策略与服务端凭证。
- 已确定至少一个**真实**管理员的 Workbench 用户 ID。

## 2. 准备配置

```sh
mkdir -p /opt/oa-approval && cd /opt/oa-approval
# 复制示例并填入真实值；.env 不得提交到仓库
cp deploy/production.env.example .env   # 或从发布产物获取
chmod 600 .env
```

必填项（缺失即启动失败）：

- `OA_ENV=production`、`NODE_ENV=production`
- `WORKBENCH_URL`、`WORKBENCH_API_AUDIENCE`、`WORKBENCH_APPLICATION_ID`
- `WORKBENCH_EXPECTED_ISSUER` 或 `WORKBENCH_ISSUER_MODE=well-known`（二选一）
- `OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS`
- `OA_SOURCE_ALLOWLIST`（或显式 `OA_SOURCE_ALLOWLIST_DISABLED=true`）
- 服务端凭证：`WORKBENCH_CLIENT_ID` + `WORKBENCH_CLIENT_SECRET`，或对应 `*_FILE`

## 3. 配置预检

预检复用与运行时**完全相同**的校验逻辑，不启动服务、不输出密钥值：

```sh
docker run --rm --env-file .env ghcr.io/zhaoyongze123/workbench-oa-approval:<tag> \
  node scripts/preflight-check.mjs
```

输出 `PASS` / `FAIL` / `WARN`。出现 `FAIL` 必须先修复配置再部署。

## 4. 启动

```sh
docker compose -f docker-compose.production.yml pull
docker compose -f docker-compose.production.yml up -d
docker compose -f docker-compose.production.yml ps
```

编排要点：

- 镜像：`ghcr.io/zhaoyongze123/workbench-oa-approval:<tag>`（由 `OA_IMAGE` / `OA_IMAGE_TAG` 覆盖）。
- 数据：命名卷 `oa_data:/app/data`，数据库、附件与备份目录同处该卷。
- 安全：只读根文件系统 + `/tmp` tmpfs、`cap_drop: ALL`、`no-new-privileges`、非 root 用户。
- 资源：CPU 与内存限制（默认 1 CPU / 512M）。
- 日志：`json-file` 轮转（10m × 5）。
- 健康检查：`GET /api/health/ready`，`start_period=30s`。
- 端口：默认 `127.0.0.1:3108`；跨机网关需改为本机私网地址。

## 5. 部署后验证

```sh
node scripts/smoke-check.mjs --base-url https://<生产域名> --expect-tier production
```

检查项：存活探针、部署层级、就绪探针（含数据库）、前端入口，以及「携带 `x-dev-user-id` 访问 `/api/me` 必须返回 401」。

## 6. 网关接入要点

- 网关终止 TLS 后转发到 `http://<主机>:<端口>`，需保留 `X-Forwarded-For`（仅在 `OA_TRUST_PROXY=true` 时被用于日志与限流）。
- 网关源站地址必须包含在 `OA_SOURCE_ALLOWLIST` 中，否则返回 403。
- 网关健康检查建议使用 `/api/health/ready`；容器内健康检查走回环地址，始终放行。
- 宿主页面嵌入依赖 `Content-Security-Policy: frame-ancestors`，由 `WORKBENCH_ORIGIN` 决定。

## 7. 停止与卸载

```sh
docker compose -f docker-compose.production.yml down          # 保留数据卷
docker compose -f docker-compose.production.yml down --volumes # 危险：删除数据库、附件与备份
```

## 8. 常见启动失败对照

| 错误信息 | 处理 |
| --- | --- |
| `production 环境严禁开启 OA_DEV_AUTH 或 OA_SEED_DEMO` | 关闭开发开关 |
| `生产环境必须配置 OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS` | 填入真实管理员 Workbench 用户 ID |
| `生产与预发布环境必须配置 OA_SOURCE_ALLOWLIST` | 配置网关源站地址或显式关闭 |
| `WORKBENCH_URL is required in production` | 补齐 Workbench 三要素 |
| `OA_ENV=staging 需要同时设置 NODE_ENV=production` | 加固层级必须与 `NODE_ENV=production` 同时使用 |
| `OA_DB_PATH 目录不可写` | 检查卷挂载与目录权限 |

## 未验证范围

- 容器实际构建与运行、只读根文件系统与卷挂载、镜像推送权限，均**未在本轮验证**。
- 真实网关的 TLS、域名、转发头与源站地址需在目标环境验证。
