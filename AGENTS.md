# AGENTS.md — Workbench OA Approval (`workbench-oa-approval`)

> Read this file first before modifying code. Detailed standards live in `docs/governance/`, `docs/architecture/`, `docs/design-system/`, and `docs/product/`.

## 1. Documentation Index
- **Engineering Standards**: `docs/governance/engineering-standards.md`
- **Workspace Hygiene**: `docs/governance/workspace-governance.md`
- **System Architecture**: `docs/architecture/architecture.md`
- **API & Agent Contracts**: `docs/architecture/api-contracts.md`
- **Design System**: `docs/design-system/README.md`, `ui-design-spec.md`, `component-contracts.md`, `page-patterns.md`, `acceptance-matrix.md`
- **Product & Acceptance**: `docs/product/experience-contract.md`, `docs/product/acceptance.md`

## 2. Architecture & Backend Redlines
1. **Modular Monolith**: Keep NestJS domain services (`ApprovalService`, `TemplateService`, `ApprovalAccessPolicy`, `NotificationService`) independent of transport. Both `WebApprovalController` (`/api/*`) and `ApprovalActionsController` (`/api/actions/*`) MUST call the same domain services.
2. **BPMN Engine vs Domain Boundary**:
   - `bpmn-engine` + `@bpmn-io/feelin` (`src/workflow/`) own stage progression, conditional gateways, pause/recover, and execution state.
   - Domain services (`src/approval/`) own approver resolution (`user_ids`, `manager`, `role`), countersign/or-sign aggregation, transfer, withdrawal, permissions, in-app notifications, and audit logs.
   - **Never** accept arbitrary BPMN XML uploads in production; always compile structured `FlowDefinition` via `compileFlowToBpmn` (`src/workflow/flow-compiler.ts`) and enforce `bpmn-moddle` element allowlist (`assertSafeBpmnXml`).
3. **Async BPMN Outside Synchronous SQLite Transactions**:
   - `better-sqlite3` transactions are strictly synchronous. Always execute `bpmn.startProcess` / `bpmn.signalStage` (including `await engine.getState()`) **outside** `sqlite.transaction(...)`, then commit CAS `lock_version` + task/notification/audit writes atomically inside the synchronous transaction.
4. **Security & Data Exposure**:
   - Never expose `bpmnStateJson` in any API response DTO.
   - Enforce object-level ACL via `ApprovalAccessPolicy`.
   - Production (`NODE_ENV=production`) MUST disable `OA_DEV_AUTH` and `OA_SEED_DEMO`.
5. **Database Migrations**:
   - `src/db/schema.ts` is the single source of truth. Run `npm run db:generate` to emit SQL migrations in `drizzle/`; never hand-write `CREATE TABLE` SQL in application code.

## 3. Frontend Design System & Experience Redlines
1. **4-Layer Stack**: React 19 + Vite 6 + Tailwind CSS v4 + `shadcn/ui` + Lucide React + TanStack Table/Query + RJSF v6 (`@rjsf/shadcn`). **Never** introduce Ant Design or competing UI libraries.
2. **Semantic Tokens & Borders**: Use CSS variables (`--border`, `--background`, `--card`, `--muted-foreground`) defined in `frontend/src/index.css`. Never use `border-black` or hardcoded hex/rgb UI colors.
3. **Approved Primitives**: Use `src/components/ui/*` (`Table`, `Select`, `Checkbox`, `Button`, `Input`, `Badge`, `Sheet`, `Tabs`, `Card`) instead of raw `<table>`, `<select>`, `<input type="checkbox">`, or `<input type="range">`.
4. **Page Titles & Progressive Disclosure**: Never add redundant explanatory subtitles under page titles. Keep business-friendly condition builders as the default UI; hide raw FEEL expressions behind an explicit advanced toggle.

## 4. Automated Gates & Verification
Run before pushing or opening a PR:
- Backend: `npm run lint && npm run typecheck && npm run build && npm test`
- Frontend: `cd frontend && npm run lint:code && npm run lint:design && npm run typecheck && npm run build`
- E2E & Package: `npx playwright test` and `npm run app:zip`

## 5. Truthfulness & Delivery Rules
- **Issue-first & PR-driven**: Every non-trivial change links a GitHub Issue (`Closes #<id>`) and uses `.github/PULL_REQUEST_TEMPLATE.md`.
- **CI green != business acceptance**: Never equate local `OA_DEV_AUTH=true` simulation, `docker compose config`, or `app:zip` packaging with real Docker container runtime or live Workbench staging verification.
- **SQLite Backup Redline**: Before production upgrades/migrations, back up SQLite consistently (e.g., `sqlite3.backup` / `.backup`), never copy live `-wal`/`-shm` files blindly.
