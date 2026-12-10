# API & Workbench Agent Contracts (`workbench-oa-approval`)

## 1. Contract Source of Truth
- OpenAPI 3.0.3 contract (`oa.approval.v1`) is defined in `src/workbench/contract.ts` (`buildOaOpenApiContract`) and exported via:
  ```bash
  node scripts/export-contract.mjs --output /tmp/oa-contract.json
  ```
- Workbench App package manifest (`schemaVersion: 2`) is assembled by `scripts/build-app-zip.mjs` from `plugin/OA_Approval_app_v1.0.0/`.

## 2. Workbench Agent Actions (`/api/actions/*`)
| Operation ID | Method & Path | Purpose |
|---|---|---|
| `oa.context.get` | `GET /api/actions/personal/context` | Current delegated member identity, OA organization and personal business preferences; no user ID input |
| `oa.template.list` | `GET /api/actions/approvals/templates` | List published approval templates |
| `oa.approval.list` | `GET /api/actions/approvals` | Query approval instances (`scope`, `status`, `search`, pagination) |
| `oa.approval.create` | `POST /api/actions/approvals` | Submit new approval with `idempotencyKey` |
| `oa.approval.get` | `GET /api/actions/approvals/:id` | Get single approval instance detail |
| `oa.approval.decide` | `POST /api/actions/approvals/:id/decide` | Approve or reject a pending task |
| `oa.approval.transfer` | `POST /api/actions/approvals/:id/transfer` | Transfer a pending task to another user |
| `oa.approval.withdraw` | `POST /api/actions/approvals/:id/withdraw` | Withdraw an in-flight approval by requester |
| `oa.approval.comment` | `POST /api/actions/approvals/:id/comments` | Comment on a visible approval |

## 3. Web API Endpoints (`/api/*`)
- **Approvals**: `GET /api/approvals`, `POST /api/approvals`, `GET /api/approvals/:id`, `POST /api/approvals/:id/decide`, `POST /api/approvals/:id/transfer`, `POST /api/approvals/:id/withdraw`.
- **Templates (Admin)**: `GET /api/admin/templates`, `POST /api/admin/templates`, `PATCH /api/admin/templates/:id`, `POST /api/admin/templates/:id/publish`, `GET /api/admin/templates/:id/versions`.
- **Notifications**: `GET /api/notifications`, `POST /api/notifications/:id/read`.
- **Users & Auth**: `GET /api/me`, `GET /api/me/session` (非秘密的当前用户资料、`devMode` 与 SDK 同源 `logoutUrl`), `GET /api/users`, plus Workbench User Sync webhook (`UserSyncController`).
- Workbench `users.sync` is a platform-to-application callback declared in the SDK registry; it is not one of the eight member-facing OA Skill actions.

## 4. API Invariants
1. **No Internal BPMN Leakage**: `bpmnStateJson` MUST NEVER appear in any Web or Agent response DTO.
2. **Idempotency**: `POST /api/approvals` accepts `idempotencyKey`; repeating the exact same key + payload returns the existing instance, while reusing a key with a different payload returns `409 Conflict`.
3. **Optimistic Locking**: Concurrent template publish or approval state updates with stale `lockVersion` return `409 Conflict`.
4. **Server-side Search & Pagination**: List endpoints support `search`, `status`, `scope`, `limit`, and `offset` in SQL rather than unbounded full-table loads.
5. **历史详情定义**：已授权实例详情及其写操作返回 `definition: { formSchema, uiSchema, stageNames }`，从实例绑定的 `templateVersionId` 读取。前端只读与本环节 RJSF 编辑必须共用该定义，不从最新发布模板推断历史标签。`definition` 只含展示所需结构与节点名称，不包含 BPMN 状态、执行配置或隐藏字段值；既有实例 ACL 与字段遮蔽顺序保持不变。
