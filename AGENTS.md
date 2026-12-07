# AGENTS.md — Workbench OA Approval (`workbench-oa-approval`)

## Architecture & Boundaries

1. **Modular Monolith**: Keep NestJS domain services (`ApprovalService`, `TemplateService`, `ApprovalAccessPolicy`) independent of transport. Both Web (`WebApprovalController`) and Workbench Agent (`ApprovalActionsController`) MUST call the exact same domain services.
2. **BPMN Engine vs Domain Boundary**:
   - `bpmn-engine` + `@bpmn-io/feelin` (`src/workflow/`) own stage progression, conditional gateways, pause/recover, and execution state.
   - Domain services (`src/approval/`) own user resolution, countersign/or-sign aggregation, transfer, withdrawal, permissions, in-app notifications, and audit logs.
   - **Never** accept arbitrary BPMN XML uploads in production; always compile structured `FlowDefinition` through `compileFlowToBpmn` (`src/workflow/flow-compiler.ts`) and enforce `bpmn-moddle` element allowlist (`assertSafeBpmnXml`).
3. **Async BPMN Outside Synchronous SQLite Transactions**:
   - `better-sqlite3` transactions are strictly synchronous. Always execute `bpmn.startProcess` / `bpmn.signalStage` (including `await engine.getState()`) **outside** `sqlite.transaction(...)`, then commit CAS `lock_version` + task/notification/audit writes atomically inside the synchronous transaction.
4. **Security & Data Exposure**:
   - Never expose `bpmnStateJson` in any API response DTO.
   - Use `ApprovalAccessPolicy` for object-level access control.
5. **Database Migrations**:
   - `src/db/schema.ts` is the single source of truth. Run `npx drizzle-kit generate` to create SQL migrations in `drizzle/`; never hand-write `CREATE TABLE` SQL in application code.
6. **Frontend Design System**:
   - React 19 + Tailwind CSS v4 + `shadcn/ui` + `@rjsf/shadcn` + TanStack Table/Query + Lucide React. Do not introduce Ant Design.
