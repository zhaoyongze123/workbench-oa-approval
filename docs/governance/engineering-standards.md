# Engineering Standards (`workbench-oa-approval`)

## 1. Purpose & Decision Boundaries
This document defines the non-negotiable engineering standards for `workbench-oa-approval`.
- **Architecture & Domain Authority**: NestJS domain services (`src/approval/`, `src/template/`, `src/notification/`) own business rules; `src/workflow/` owns BPMN execution only.
- **UI & Experience Authority**: `docs/design-system/` and `docs/product/experience-contract.md` govern all visual, component, copy, and interaction decisions.
- **No Unnecessary Complexity**: Reuse mature OSS (`shadcn/ui`, TanStack Table/Query, RJSF, `bpmn-engine`, `@bpmn-io/feelin`, Drizzle ORM, `@basilos-ai/workbench-sdk`). Do not introduce microservices, Redis, message queues, Ant Design, or custom workflow engines.

Agent 业务扩展还须遵循 [OA Agent 全业务能力建设标准](../workbench/agent-capability-standard.md)：复用同一领域服务与模型，保持旧契约兼容，落实 Scope/对象权限、幂等/CAS、可观测性和真实任务证据。该标准细化现有治理，不建立额外流程或进度台账。

## 2. Backend & Data Standards
1. **Controller Thinness**: Controllers (`WebApprovalController`, `ApprovalActionsController`, `TemplateController`, `NotificationController`) validate input and delegate immediately to domain services. Never duplicate business logic between Web and Agent controllers.
2. **BPMN Safety**:
   - All published flows MUST compile from structured `FlowDefinition` through `compileFlowToBpmn` (`src/workflow/flow-compiler.ts`).
   - All compiled XML MUST pass `assertSafeBpmnXml` (`bpmn-moddle` element allowlist) before execution.
   - FEEL conditions (`@bpmn-io/feelin`) MUST evaluate strictly to boolean when branching gateways.
3. **SQLite Transaction & Concurrency Discipline**:
   - `better-sqlite3` transactions are synchronous. Never `await` inside `sqlite.transaction(...)`.
   - Execute async `bpmn-engine` calls (`startProcess`, `signalStage`, `getState()`) before entering the synchronous SQLite transaction.
   - Persist state transitions with optimistic CAS (`lock_version`) and return `409 Conflict` on stale writes.
   - Enforce idempotency keys with payload hash comparison (`409` on key reuse with different payload).
4. **Security & Environment Guards**:
   - Never serialize `bpmnStateJson` in HTTP responses.
   - Enforce object-level authorization via `ApprovalAccessPolicy`.
   - In `NODE_ENV=production`, `OA_DEV_AUTH` and `OA_SEED_DEMO` MUST be hard-disabled.
5. **Schema & Migrations**:
   - Edit `src/db/schema.ts` and generate SQL via `npm run db:generate` into `drizzle/`.

## 3. Frontend & Design Gate Standards
1. **Strict Component & Token Discipline**:
   - All pages and feature components MUST follow `docs/design-system/component-contracts.md`.
   - `frontend/scripts/check-design-system.mjs` (`npm run lint:design`) enforces objective rules (`raw-table`, `raw-select`, `raw-checkbox`, `raw-range`, `hardcoded-color`, `harsh-border`).
   - Any exception requires an explicit per-file, per-rule, reason-documented entry in `ALLOWLIST` — never disable `lint:design` globally.
2. **Code Quality (`npm run lint:code`)**:
   - `frontend/eslint.config.mjs` enforces TypeScript, React Hooks (`eslint-plugin-react-hooks`), and React Refresh (`eslint-plugin-react-refresh`) rules on `frontend/src`.
3. **State & Forms**:
   - Use TanStack Query for server state and cache invalidation.
   - Use `@rjsf/shadcn` + `@rjsf/validator-ajv8` for dynamic approval forms; preserve lossless JSON Schema round-tripping in `TemplatesPage`.

## 4. Testing & Verification Matrix
| Layer | Tool | Command | Required For |
|---|---|---|---|
| Backend Lint & Types | ESLint + TypeScript | `npm run lint && npm run typecheck` | Every PR |
| Architecture & Dead Code | `dependency-cruiser` + `knip` | `npm run lint:arch && npm run lint:deadcode` | Every PR |
| Security & OA Rules | Gitleaks + Semgrep | CI `security-and-guardrails` (`.semgrep/oa-guardrails.yml`) | Every PR |
| Backend Unit/Integration/Perf | Vitest + Supertest + Query Budget | `npm test` | Every PR |
| OpenAPI & App Package | `export-contract.mjs` / `build-app-zip.mjs` | `npm run app:zip` | Every PR |
| Frontend Code & Design | ESLint + `check-design-system.mjs` | `cd frontend && npm run lint` | Every PR |
| Frontend Build & Types | TypeScript + Vite | `cd frontend && npm run typecheck && npm run build` | Every PR |
| Browser E2E | Playwright (Chromium) | `npx playwright test` | Every PR touching UI/API |

> **Governance Protection & Honest Status**: `.github/CODEOWNERS` covers `.github/`, `AGENTS.md`, `package.json`/`package-lock.json` (root & `frontend/`), `scripts/`, ESLint/TS/Depcruise/Knip/Semgrep configs, and guardrail/security tests. Branch `main` is protected by active GitHub Ruleset `main-guardrails` (`id: 28920234`, `enforcement: active`, `bypass_actors: []`) requiring PRs + strict required status checks matching exact CI job names (`source-checks / backend-checks`, `source-checks / frontend-and-e2e`, `source-checks / security-and-guardrails`). Mandatory 1-reviewer / Code-Owner approval is **not** enabled while operating as a solo developer (GitHub blocks self-approval); enable `required_approving_review_count: 1` + `require_code_owner_review: true` when a second reviewer is added.

## 5. Governance Coverage Matrix

| Dimension | Enforcement Tier | Mechanism / Exact Check | Uncovered Risk / Limitation |
|---|---|---|---|
| Type Safety & Async Hygiene | **Hard Gate (CI)** | `tsc --noEmit` + Type-aware ESLint (`no-explicit-any`, `no-floating-promises`, `no-misused-promises`, `await-thenable`) | Dynamic `JSON.parse` payloads still rely on runtime Zod / AJV validation |
| Architecture & Import Boundaries | **Hard Gate (CI)** | `dependency-cruiser` (`npm run lint:arch`) + ESLint `no-restricted-globals: fetch` in `frontend/src/pages/` | Does not inspect runtime DI bindings inside NestJS `@Module` decorators |
| Dead Code & Unused Deps | **Hard Gate (CI)** | `knip` (`npm run lint:deadcode`) | Frontend dead exports are not scanned by root `knip` config |
| Design System & UI Primitives | **Hard Gate (CI)** | `frontend/scripts/check-design-system.mjs` (`npm run lint:design`) | Subjective layout spacing, copy tone, and visual polish require human UI review |
| React Compiler / Hook Advisories | **Warning** | `react-hooks/incompatible-library` (TanStack Table) | Non-blocking warning; verified at runtime via Playwright E2E |
| Secret & Custom OA Safety Rules | **Hard Gate (CI)** | Gitleaks `v8.30.1` + Semgrep `1.187.0` (`.semgrep/oa-guardrails.yml` + `--test`) | Custom rules catch known patterns only, not novel business-logic flaws |
| Core Domain, Schema & Query Budget | **Hard Gate (CI)** | Vitest (`approval-domain`, `workflow-security`, `form-schema-roundtrip`, `query-budget`, `guardrails-negative`) + Playwright E2E | In-memory/temp SQLite only; does not replace Docker volume or live Workbench staging tests |
| Protected Governance Files | **Partial (Ruleset + CODEOWNERS)** | GitHub Ruleset `main-guardrails` (`main` requires PR + 3 CI checks) + `.github/CODEOWNERS` | Solo-developer mode: `require_code_owner_review` is `false` (self-approval impossible) |

## 6. Backup & Deployment Redlines
- **SQLite Backup**: Always use consistent SQLite backup (`sqlite3.backup` or SQLite `.backup` command) before upgrading or migrating a live database. Never copy a hot `.sqlite` file without checkpointing/excluding inconsistent `-wal`/`-shm` pairs.
- **Verification Honesty**: Local dev-auth (`OA_DEV_AUTH=true`), `docker compose config`, and `npm run app:zip` do NOT constitute production Docker runtime or live Workbench staging verification. Report each verification tier separately.

## 7. Dependency Upgrade Policy（依赖升级治理规范）
- **Disable Automated Upgrade PRs**: Do **not** maintain `.github/dependabot.yml` scheduled version updates, and keep GitHub **Dependabot security updates** disabled so automated bots never open unsolicited dependency bump PRs.
- **Keep Vulnerability Detection & Alerts**: Keep GitHub **Dependency graph** and **Dependabot alerts** enabled to continuously detect and surface dependency security advisories.
- **Deliberate, Human/Agent-Driven Upgrades**: All dependency upgrades (both routine versions and security fixes) MUST be proactively evaluated, tested, and applied by engineers or Coding Agents with full scope, compatibility, and risk analysis across local and CI gates. Do not chase meaningless latest versions.
- **Security Register**: Document supply-chain verification, runtime mitigations, and risk-acceptance criteria for deferred advisories in `docs/governance/dependency-security-register.md`.

## 8. Production Readiness Standards（生产就绪规范）
- **Environment Tiers**: `OA_ENV` (`development` / `staging` / `production`) is the single switch for environment behavior; hardened tiers (`staging`, `production`) MUST run with `NODE_ENV=production` and MUST reject `OA_DEV_AUTH` / `OA_SEED_DEMO` at startup.
- **Fail-Fast Validation**: Runtime configuration is validated once at startup (`src/config/runtime-config.ts`). Production MUST provide real bootstrap admins, an absolute persistent database path, and a source allowlist (or an explicit, documented opt-out).
- **Test-Header Isolation**: Headers that only exist for development or testing (`x-dev-user-id`, `x-oa-test-*`) MUST be stripped before business logic in hardened tiers.
- **Source Access Control**: Allowlists are evaluated against the real socket address; forwarded headers may only influence logging and rate-limit keys.
- **Single Instance**: SQLite, in-memory rate limiting and local attachment storage forbid multi-replica deployments.
- **Health & Observability**: `/api/health/live` MUST stay database-free; `/api/health/ready` MUST return 503 when the database is unavailable; logs MUST be structured and MUST NOT contain credentials or request/response bodies.
- **Backup & Rollback**: Every production upgrade or migration MUST be preceded by a consistent SQLite backup; rollback = restore backup + redeploy the previous image tag. Migrations MUST NOT be assumed reversible.
- **Verification Honesty**: Static checks (`docker compose config`, preflight, packaging) and CI green MUST NOT be reported as container-runtime or live-platform verification. Keep `docs/operations/` in sync with any change to deployment, backup, or observability behavior.
