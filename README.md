# Workbench OA Approval (`workbench-oa-approval`)

AI-native 轻量级 OA 审批系统（Workbench App 子应用），基于模块化单体架构组装成熟开源引擎。

## 技术栈

- **后端框架**：NestJS 11 (Node.js ESM) + TypeScript
- **工作流与规则引擎**：`bpmn-engine` + `@bpmn-io/feelin`（禁止 `<scriptTask>` 与原生 JS 表达式）
- **数据层**：Drizzle ORM + SQLite (`better-sqlite3`, WAL 模式, 乐观锁 CAS)
- **平台接入**：`@basilos-ai/workbench-sdk`（浏览器身份、Gateway Action、`users.sync`）
- **前端验证 (`frontend-poc/`)**：React 19 + Vite + Tailwind CSS v4 + `@rjsf/shadcn` + `@rjsf/validator-ajv8`
- **测试**：Vitest (`unplugin-swc`) + Supertest

## 本地运行与验证

```sh
# 1. 后端安装、构建与 P0 全套验证
npm install
npm run build
npm test

# 2. 前端 RJSF + shadcn + React 19 构建验证
cd frontend-poc
npm install
npm run build
```
