# System Architecture (`workbench-oa-approval`)

## 1. Architectural Pattern: Modular Monolith
`workbench-oa-approval` is a single-process NestJS 11 + React 19 modular monolith backed by SQLite (WAL mode) via Drizzle ORM.

```
Browser (React 19 + shadcn/ui + RJSF)       Workbench Agent / SDK
               │                                      │
               ▼                                      ▼
   WebApprovalController                  ApprovalActionsController
   TemplateController                     UserSyncController
   NotificationController                             │
               └──────────────┬───────────────────────┘
                              ▼
         ┌────────────────────────────────────────┐
         │       NestJS Domain Services           │
         │  ApprovalService · TemplateService     │
         │  ApprovalAccessPolicy                  │
         │  NotificationService                   │
         └──────────────┬──────────────┬──────────┘
                        │              │
                        ▼              ▼
             WorkflowAdapter       SQLite (better-sqlite3 + Drizzle)
        (bpmn-engine + feelin +    WAL + CAS lock_version +
         bpmn-moddle allowlist)    sync transaction boundary
```

## 2. Module Responsibilities
1. **Transport Controllers**:
   - Web API (`src/approval/web-approval.controller.ts`, `src/template/template.controller.ts`, `src/notification/notification.controller.ts`): Authenticated browser session or Workbench iframe context.
   - Agent Actions (`src/workbench/approval-actions.controller.ts`) & User Sync (`src/workbench/user-sync.controller.ts`): `@basilos-ai/workbench-sdk` integration.
   - Both channels MUST invoke the same domain services (`ApprovalService`, `TemplateService`, `NotificationService`) and share `ApprovalAccessPolicy`.
2. **Workflow Engine Adapter (`src/workflow/`)**:
   - `flow-compiler.ts`: Compiles structured `FlowDefinition` JSON into safe BPMN 2.0 XML (`compileFlowToBpmn`) and validates via `bpmn-moddle` element allowlist (`assertSafeBpmnXml`).
   - `bpmn-runtime.ts`: Wraps `bpmn-engine` v26 and `@bpmn-io/feelin` v7 for process start, stage signaling, conditional gateway evaluation, and state snapshot serialization.
3. **Domain & Persistence (`src/approval/`, `src/template/`, `src/db/`)**:
   - `ApprovalService`: Handles submit, approve/reject (with `all` countersign & `any` or-sign aggregation), transfer, withdraw (preserving `terminated: true` snapshot), and audit logs.
   - `TemplateService`: Draft isolation (`draftFlowConfigJson`), versioned publish with CAS `lock_version` conflict detection (`409`), and version history retrieval.
   - `src/db/schema.ts`: Single source of truth for Drizzle SQLite tables and `drizzle/` migrations.

## 3. Concurrency & Transaction Model
1. `better-sqlite3` transactions are strictly synchronous and throw/commit prematurely if `await` is used inside.
2. Therefore, every state-mutating workflow operation follows:
   - **Phase 1 (Read & Validate)**: Load instance + `lock_version`, enforce `ApprovalAccessPolicy`, validate task/form/idempotency.
   - **Phase 2 (Async BPMN Execution)**: Execute `bpmn.startProcess` or `bpmn.signalStage` (including `await engine.getState()`) **outside** SQLite transaction.
   - **Phase 3 (Atomic Commit)**: Run `sqlite.transaction(...)` synchronously, checking `WHERE id = ? AND lock_version = ?` (returning `409 Conflict` if 0 rows updated) and updating tasks, notifications, and audit logs together.
