# AGENTS.md — Workbench OA Approval (`workbench-oa-approval`)

> Read this file first before modifying code. Detailed standards live in `docs/governance/`, `docs/architecture/`, `docs/design-system/`, and `docs/product/`.

## 1. Documentation Index
- **Engineering Standards**: `docs/governance/engineering-standards.md`
- **Workspace Hygiene**: `docs/governance/workspace-governance.md`
- **System Architecture**: `docs/architecture/architecture.md`
- **API & Agent Contracts**: `docs/architecture/api-contracts.md`
- **Agent Capability Standard**: `docs/workbench/agent-capability-standard.md`（能力范围、设计契约、安全与真实任务验收；新增或扩展 Agent 能力前必读）
- **Design System (6 Layers)**: `docs/design-system/README.md`, `product-design-contract.md` (L6), `interaction-design.md` (L5), `page-patterns.md` (L4), `component-contracts.md` (L3–L2), `ui-design-spec.md` (L1), `acceptance-matrix.md`
- **Product & Acceptance**: `docs/product/experience-contract.md`, `docs/product/acceptance.md`

## 2. Mandatory 6-Step Coding Agent Development Order
For every frontend or full-stack feature/fix, execute in this exact order:
1. **用户目标与产品需求 (L6)**: Clarify user role, business closure, and zero-technical-leakage requirements (`product-design-contract.md`).
2. **成熟产品参考与功能对照 (L6)**: Benchmark against DingTalk OA + `shadcn/ui` + `Impeccable` before designing UI.
3. **交互设计与页面模式 (L5–L4)**: Choose container (`Popover` / `FormDialog` / `FormDrawer` / Page) via `interaction-design.md` and layout via `page-patterns.md`.
4. **公共组件选型与复用 (L3–L2)**: Reuse `FormDialog`, `FormDrawer`, `MemberGroupPicker`, `ConfirmDialog`, `EmptyState`, `AccessDeniedState`, `Toast` (`sonner`), and `audit-formatter.ts` before writing custom page markup.
5. **前后端实现**: Implement clean, type-safe NestJS + React 19 code preserving all existing boundaries.
6. **真实业务操作与产品验收**: Verify in a real browser (Playwright + screenshot inspection via `read_file`) covering both Admin and Regular Member roles — never rely solely on unit tests or build success.

## 3. Architecture & Backend Redlines
1. **Modular Monolith**: Keep NestJS domain services (`ApprovalService`, `TemplateService`, `ApprovalAccessPolicy`, `NotificationService`) independent of transport. Both `WebApprovalController` (`/api/*`) and `ApprovalActionsController` (`/api/actions/*`) MUST call the same domain services.
2. **BPMN Engine vs Domain Boundary**:
   - `bpmn-engine` + `@bpmn-io/feelin` (`src/workflow/`) own stage progression, conditional gateways, pause/recover, and execution state.
   - Domain services (`src/approval/`) own approver resolution (`user_ids`, `manager`, `role`, `user_group`, `form_user`, `self_select`), countersign/or-sign aggregation, transfer, withdrawal, permissions, in-app notifications, and audit logs.
   - **Never** accept arbitrary BPMN XML uploads in production; always compile structured `FlowDefinition` via `compileFlowToBpmn` (`src/workflow/flow-compiler.ts`) and enforce `bpmn-moddle` element allowlist (`assertSafeBpmnXml`).
3. **Async BPMN Outside Synchronous SQLite Transactions**:
   - `better-sqlite3` transactions are strictly synchronous. Always execute `bpmn.startProcess` / `bpmn.signalStage` (including `await engine.getState()`) **outside** `sqlite.transaction(...)`, then commit CAS `lock_version` + task/notification/audit writes atomically inside the synchronous transaction.
4. **Security & Data Exposure**:
   - Never expose `bpmnStateJson` in any API response DTO.
   - Enforce object-level ACL via `ApprovalAccessPolicy` and CASL.
   - Production (`NODE_ENV=production`) MUST disable `OA_DEV_AUTH` and `OA_SEED_DEMO`.
5. **Database Migrations**:
   - `src/db/schema.ts` is the single source of truth. Run `npm run db:generate` to emit SQL migrations in `drizzle/`; never hand-write `CREATE TABLE` SQL in application code.

## 4. Frontend Design System & Experience Redlines
1. **6-Layer Stack**: React 19 + Vite 6 + Tailwind CSS v4 + `shadcn/ui` + Lucide React + `sonner` + TanStack Table/Query + RJSF v6 (`@rjsf/shadcn`) + FlowGram 0.5.7. **Never** introduce Ant Design or competing UI libraries.
2. **Semantic Tokens & Borders**: Use CSS variables (`--border`, `--background`, `--card`, `--muted-foreground`) defined in `frontend/src/index.css`. Never use `border-black` or hardcoded hex/rgb UI colors.
3. **Approved Primitives & L3 Composites**: Use `src/components/ui/*` and `src/components/composite/*` (`FormDialog`, `FormDrawer`, `MemberGroupPicker`, `EmptyState`, `AccessDeniedState`, `ConfirmDialog`). Never use raw `<table>`, `<select>`, `<input type="checkbox">`, `<input type="range">`, or `h-[calc(100vh-...)]` / `min-h-[640px]`.
4. **Page Titles & Progressive Disclosure**: Never add redundant explanatory subtitles under page titles. Keep business-friendly wording by default; never expose raw `stage_*` IDs, template `code`s, `enable_user`-style enums, or raw JSON to business users.

## 5. Automated Gates & Verification
Run before pushing or opening a PR:
- Backend: `npm run lint && npm run lint:arch && npm run lint:deadcode && npm run typecheck && npm run build && npm test`
- Frontend: `cd frontend && npm run lint:code && npm run lint:design && npm run typecheck && npm run build && npm run build-storybook`
- E2E & Package: `npx playwright test` and `npm run app:zip`

## 6. Domain Pattern Delivery Loop
For changes to a complex business UI domain, follow the existing L3–L6 design contracts and the applicable pattern in `docs/design-system/domain-patterns/README.md`. Domain Patterns are a vertical refinement of the existing six-layer system, not an additional governance layer or a second progress tracker.

Before implementation, complete this sequence in the Issue/PR design record:
1. Research representative mature products and real user tasks; identify roles, business rules, and failure costs.
2. Define supported capabilities and explicit limits, including each format, state, permission, and edge boundary that applies.
3. Specify interaction and recovery behavior using L5, page/container choice using L4, product outcomes using L6, and shared component responsibilities using L3.
4. Run a small PoC against representative real or authorized samples before committing to a technical approach; synthetic fixtures alone do not prove real-sample behavior.
5. Record the technical choice and component/API contract, including ownership and downstream consumers.
6. Implement the contract, then map every claimed capability and boundary to a sample, automated check and result, browser screenshot/video, and known limitation.
7. Obtain an independent review of the implementation and evidence. A base primitive or generic L3 component Storybook story does not prove a composed domain workflow is mature.

The Issue is the source of truth for the requested outcome and acceptance criteria. The PR is the source of truth for implementation and evidence. Do not create a separate progress table. Missing evidence must remain explicitly unverified and must not be reported as complete.

## 7. Truthfulness & Delivery Rules
- **Issue-first & PR-driven**: Every non-trivial change links a GitHub Issue (`Closes #<id>`) and uses `.github/PULL_REQUEST_TEMPLATE.md`.
- **CI green != business acceptance**: Never equate local `OA_DEV_AUTH=true` simulation, `docker compose config`, or `app:zip` packaging with real Docker container runtime or live Workbench staging verification.
- **SQLite Backup Redline**: Before production upgrades/migrations, back up SQLite consistently (e.g., `sqlite3.backup` / `.backup`), never copy live `-wal`/`-shm` files blindly.

## 8. Production Runtime Redlines
1. **Deployment Tiers**: `OA_ENV` selects `development` / `staging` / `production` (falls back to `NODE_ENV`). `staging` and `production` are hardened tiers and MUST run with `NODE_ENV=production`.
2. **No Dev Shortcuts in Hardened Tiers**: `OA_DEV_AUTH` and `OA_SEED_DEMO` MUST fail startup in hardened tiers, and `x-dev-user-id` style test headers MUST be stripped before any business logic runs.
3. **Fail-Fast Configuration**: All runtime configuration is validated once at startup via `src/config/runtime-config.ts`; production additionally requires real bootstrap admins (`OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS`), an absolute persistent `OA_DB_PATH`, and a source allowlist (or an explicit opt-out).
4. **Source Access Control**: The allowlist is evaluated against the real socket address (never a spoofable forwarded header); loopback stays allowed so container health checks keep working.
5. **Single Instance Only**: SQLite, in-memory rate limiting and local attachment storage forbid horizontal scaling. Never deploy more than one replica.
6. **Health & Logs**: `/api/health/live` must not touch the database; `/api/health/ready` must return 503 when the database is unavailable. Logs must stay structured and must never contain credentials or request bodies.
7. **Operations Docs**: Any change to runtime configuration, deployment, backup, or observability behavior MUST keep `docs/operations/` in sync.
