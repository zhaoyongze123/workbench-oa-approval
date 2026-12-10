# API & Workbench Agent Contracts (`workbench-oa-approval`)

Agent 全业务扩展的能力范围、拟议 Action/Scope、共享设计模型、兼容与真实任务验收见 [OA Agent 全业务能力建设标准](../workbench/agent-capability-standard.md)；以下清单描述当前接口，不代表拟议能力已实现。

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
| `oa.workbench.summary` | `GET /api/actions/approvals/summary` | Current member tab counts and visible unread notification count |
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

## 5. Template Draft Caller-Version Contract（ACE-3 首批）

以下为Web模板管理契约，也是后续Agent设计Action必须复用的服务约束；本批没有新增Agent草稿设计/模拟接口。

| 操作 | 调用方约束 | 回执与冲突 |
| --- | --- | --- |
| `POST /api/templates` 新建 | 新code且不传templateId/expectedLockVersion | 返回新模板与lockVersion；已有code409，不会按code覆盖 |
| 同接口更新草稿 | 同时传templateId与读取时的expectedLockVersion，code须匹配该模板 | 按ID+version CAS，返回新lockVersion；旧/未来版本409且不写入 |
| `POST /api/templates/:id/publish` | 正文必须带expectedLockVersion；Studio使用刚保存草稿的回执版本 | 既有版本回执另含templateLockVersion，为事务实际写入的模板版本；过期409且不新增正式版本 |
| `POST /api/admin/templates/:id/versions/:versionId/restore` | 正文必须带当前草稿expectedLockVersion，历史版本须属于该模板 | 新草稿与新lockVersion；过期409，历史正式版本及在途实例不变 |

调用方不得无条件读最新版本后重放旧修改来绕过409。Studio后台查询不会按服务端版本号重建编辑器；冲突时保留本地修改，用户确认放弃后且最新查询成功才替换。发布成功使用templateLockVersion续写，不能沿用发布前的草稿版本。

这是对已有Web写接口的有意收紧：旧页面/客户端无版本更新已有code会409，publish/restore无版本正文会400；应刷新到新前端并重新读取。新建未占用code仍兼容。既有8项成员Workbench Action未改变。发布仍需管理员与现有权威发布校验；无副作用草稿模拟、统一设计校验报告、精确patch与基于摘要的确认绑定尚属后续ACE-3范围，不能据本批CAS宣称设计能力已完成。
