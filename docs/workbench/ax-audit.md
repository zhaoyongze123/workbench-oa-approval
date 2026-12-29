# OA 全站 Agent Experience (AX) 专项审计与优化记录

> 基于真实 Workbench Agent 调用复盘、仓库源码、`oa-openapi.json` 及 `@basilos-ai/workbench-sdk` `0.1.0-beta.9` 核查结论。

---

## 1. 问题归属与真实根因（OA 应用 vs SDK vs Workbench 平台）

| 现象 | 真实根因 | 归属 | 处理方式 |
|---|---|---|---|
| `oa.template.save-draft` / `patch` / `validate` / `simulate` / `diff` 在 Agent 工具描述中退化为 `{"body":{}}` | `src/workbench/action-definition.ts` 使用 `zodToJsonSchema(..., { $refStrategy: 'root' })`，以及 `validateDraftSchema`（`z.union`）、`designPatchOperationSchema`（`z.discriminatedUnion`）、`FlowDefinitionV2Schema`（递归引用）在 OpenAPI 3.0 中生成了深层 JSON Pointer `$ref`（`#/components/schemas/.../properties/...`）和/或 `anyOf`/`allOf`，平台 OpenAPI 解析器无法展开。 | **OA 应用契约层** | **已修复**：新增 `normalizeOpenApiInputSchema` 内联全部非循环 `$ref`、限制递归节点展开 1 层后降级、解包单元素 `allOf`；扁平化 `validateDraftSchema` 与 `designPatchOperationSchema`；在 `scripts/build-app-zip.mjs` 增加硬门禁。 |
| `oa.approval.list` 被标为 `discovery-only` | `src/workbench/contract.ts` 对 `listActionSchema.shape` 中单个 `ZodOptional` 调用 `zodToJsonSchema`，生成 `{"anyOf":[{"not":{}},...]}`。 | **OA 应用契约层** | **已修复**：改为转换整个 `listActionSchema` 后取 `properties` 作为 query 参数，彻底消除 `anyOf/not`。 |
| `oa.approval.create` 被标为 `discovery-only` | `src/workbench/contract.ts` 在 OpenAPI `parameters` 声明了 `in: 'header'` 参数 `Idempotency-Key`（尽管 body 已有 `idempotencyKey`）。 | **OA 应用契约层** | **已修复**：从 OpenAPI 参数中移除 `Idempotency-Key` header 声明，统一走 body `idempotencyKey`。 |
| `oa.analytics.query` 等时间参数易报 400 | `z.string().datetime()` 默认仅接受 `Z` 后缀，拒绝 `+08:00` 等偏移。 | **OA 应用契约层** | **已修复**：统一升级为 `z.string().datetime({ offset: true })` 并补充示例说明。 |
| 多次关键词搜索截断（18–24KB）且无总览入口 | 缺乏单次返回全站业务域、权限与工作流指引的紧凑入口。 | **OA 应用 + 平台发现** | **OA 侧已缓解**：新增 `GET /api/actions/capabilities`（`oa.capabilities`），单次返回 5 个域的能力与当前用户权限。 |
| 误建草稿无法通过 Action 清理 | 模板设计能力集缺少未发布草稿删除接口。 | **OA 应用能力层** | **已修复**：新增 `oa.template.delete-draft`，严格限定 `status='draft'`、无历史版本、无实例引用，并强制 CAS `expectedLockVersion` 与审计日志。 |
| Action 失败缺少统一恢复字段 | `ZodExceptionFilter` 与 `HttpException` 缺少 `code`/`retryable`/`recoveryHint`。 | **OA 应用异常层** | **已修复**：新增 `ActionExceptionFilter`，保留既有字段并统一补充 `code`、`retryable`、`recoveryHint`。 |
| 首次调用某 Scope 返回 `authorized, executed: false` 需重试 | 平台按 Scope 首次授权的代理执行机制。 | **Workbench 平台** | 记录并在 `SKILL.md` 说明；OA 侧无法绕过平台授权。 |
| 上游 400/校验失败被平台吞掉并回报 `outcome_unknown` | 平台网关/执行器未透传部分 4xx 错误体。 | **Workbench 平台** | OA 侧通过 100% 扁平契约减少首次参数错误，并保留 `oa.approval.recover`、CAS 与稳定 `code` 核对机制。 |
| `@basilos-ai/workbench-sdk` `beta.9` | 仅负责网关验签、Scope 校验、`@ExposeApi` 扫描与契约发布，非上述缺陷根因。 | **SDK（无缺陷）** | 保持 `beta.9`，不做无关升级（遵循 `integration-audit.md`）。 |

---

## 2. 保留的 ACE 可靠性红线（未削弱项）

- **不牺牲并发安全**：409 冲突仍强制要求重新读取最新版本与差异确认，不自动带最新 `lockVersion` 覆盖。
- **不移除高影响确认摘要**：`oa.template.publish`、`oa.template.restore`、`oa.template.configure`、`oa.admin.user.role`、`oa.admin.user.status`、`oa.settings.update`、`oa.admin.organization.change` 继续保留内容摘要绑定。
- **不引入第二套表单 DSL**：继续沿用 JSON Schema + UI Schema + FEEL + `FlowDefinitionV2`。
- **事务与权限边界不变**：`oa.template.delete-draft` 仅限管理员，同步 SQLite 事务 CAS 校验，且禁止删除已发布、有历史版本或有实例引用的模板。

---

## 3. 独立 AX 评估体系（与 ACE 分账）

- 原有 ACE 评估脚本（`scripts/agent-evaluation*.mjs`）与固定 15 类 / 扩展 6 类数据集**保持原样不变**。
- 新增独立 AX 评估入口：`npm run ax:eval`（`scripts/ax-evaluation.mjs`），执行：
  1. **全站 OpenAPI 静态契约审计**（断言契约完整率 100%、空 body = 0、深层 `$ref` = 0、`in: header/cookie` = 0、query `anyOf/not` = 0）。
  2. **6 个本地协议级 AX 场景**（隔离内存 SQLite + 真实 NestJS Domain Services，统计调用次数、首次参数正确率、无效调用比例、错误恢复成功率、遗留错误草稿数）。
- **真实平台边界**：`ax:eval` 的本地协议回归不替代真实 Workbench Runtime（`liveWorkbenchStatus` 明确标记为 `not_run`）。
