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
