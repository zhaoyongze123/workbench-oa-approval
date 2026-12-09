# Workbench OA Approval (`workbench-oa-approval`)

AI-native 轻量级 OA 审批系统（Workbench App 子应用），基于模块化单体架构组装成熟开源引擎。

## 技术栈

- **后端框架**：NestJS 11 (Node.js ESM) + TypeScript
- **工作流与规则引擎**：`bpmn-engine` + `bpmn-moddle`（Allowlist 白名单）+ `@bpmn-io/feelin`
- **数据层**：Drizzle ORM + Drizzle Kit 迁移 + SQLite (`better-sqlite3`, WAL 模式, 乐观锁 CAS)
- **平台接入**：`@basilos-ai/workbench-sdk`（浏览器身份、Gateway Action、`users.sync`、OpenAPI 契约、`schemaVersion: 2` 应用包）
- **前端**：React 19 + Vite 6 + Tailwind CSS v4 + `shadcn/ui` + `@rjsf/shadcn` + TanStack Table & Query + React Router + Lucide
- **测试与部署**：Vitest + Supertest + Playwright + Docker Compose

## 本地运行与验证

```sh
# 1. 构建后端与前端
npm install
npm run build
cd frontend && npm install && npm run build && cd ..

# 2. 本地演示启动（开发模式含多角色切换与内置模板）
OA_DEV_AUTH=true OA_SEED_DEMO=true node dist/main.js
# 访问 http://127.0.0.1:3108

# 3. 单元测试与集成测试
npm run lint
npm test

# 4. Playwright 端到端测试
npx playwright test

# 5. 导出 OpenAPI 契约 & 打包 Workbench App ZIP
node scripts/export-contract.mjs --output /tmp/oa-contract.json
npm run app:zip
```

## Docker 部署

```sh
cp .env.example .env
docker compose up -d --build
```

## 生产部署

生产目标形态为**单机 Docker Compose + 外部网关终止 TLS**，镜像由 GitHub Actions 按 tag 推送至 GHCR。

```sh
# 1. 配置预检（复用运行时校验逻辑）
docker run --rm --env-file .env ghcr.io/zhaoyongze123/workbench-oa-approval:<tag> node scripts/preflight-check.mjs

# 2. 启动
docker compose -f docker-compose.production.yml up -d

# 3. 部署后冒烟
node scripts/smoke-check.mjs --base-url https://<生产域名> --expect-tier production
```

部署层级通过 `OA_ENV`（development / staging / production）区分；staging 与 production 禁止开发身份、演示数据与测试请求头。完整手册见 [生产运维文档](docs/operations/README.md)。

Workbench URL、API audience、应用 ID 与 issuer 校验策略从环境变量加载；生产必须显式配置。默认 issuer 策略为 `WORKBENCH_ISSUER_MODE=well-known`，也可设置 `WORKBENCH_EXPECTED_ISSUER` 固定 issuer。HTTP 仅允许显式启用的本机回环地址。应用凭证如需使用必须成对配置；容器可用 `WORKBENCH_CLIENT_ID_FILE` 与 `WORKBENCH_CLIENT_SECRET_FILE` 读取 secret 文件。详细边界见 [Workbench 集成审计](docs/workbench/integration-audit.md)。
