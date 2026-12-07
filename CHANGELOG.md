# Changelog

All notable changes to `workbench-oa-approval` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added (Automated Guardrails — Issue #5)
- Added `dependency-cruiser` (`npm run lint:arch`) enforcing modular monolith layer boundaries and zero circular dependencies, plus ESLint ban on raw `fetch()` in `frontend/src/pages/`.
- Added `knip` (`npm run lint:deadcode`) for unused files/exports/dependencies detection.
- Added `.semgrep/oa-guardrails.yml`, Gitleaks secret scanning in CI, `.github/dependabot.yml`, and `.github/CODEOWNERS`.
- Extracted `frontend/src/lib/form-schema.ts` (fixing compound FEEL parse edge case) and added `test/form-schema-roundtrip.spec.ts` + `test/query-budget.spec.ts` (SQLite query budget & `EXPLAIN QUERY PLAN` index checks).

### Added (Engineering Governance — Issue #3)
- Upgraded `AGENTS.md` and added `CONTRIBUTING.md`, `CHANGELOG.md`, and `.github/PULL_REQUEST_TEMPLATE.md`.
- Added governance, architecture, design-system, and product documentation under `docs/governance/`, `docs/architecture/`, `docs/design-system/`, and `docs/product/`.
- Added executable frontend ESLint (`frontend/eslint.config.mjs`, `npm run lint:code`) and design-system static gate (`frontend/scripts/check-design-system.mjs`, `npm run lint:design`).
- Refactored GitHub Actions into reusable `.github/workflows/source-checks.yml` and `.github/workflows/ci.yml`.

### Added & Changed (Milestone 2 + Global UI Refactoring — Issue #1 / PR #2)
- Full React 19 + Vite 6 + Tailwind CSS v4 + `shadcn/ui` + TanStack Table/Query + RJSF v6 (`@rjsf/shadcn`) frontend replacing `frontend-poc/`.
- Collapsible `AppShell` sidebar, sticky header/breadcrumb, 4-tab `TemplatesPage` (with 3-panel Form Builder & Visual Flow Designer), `WorkbenchPage`, `NewApprovalPage`, `InstanceDetailSheet`, and `NotificationsPage`.
- Production admin bootstrap (`OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS`), production guard disabling `OA_DEV_AUTH` & `OA_SEED_DEMO`, multi-user/manager/role approvers, FEEL boolean check, CAS `lock_version` publish conflict handling, draft isolation, idempotency hash verification, server-side SQL search, and template version history API.
- `Dockerfile`, `docker-compose.yml`, `.env.example`, Playwright E2E suite, and Workbench App v2 ZIP packaging (`scripts/build-app-zip.mjs`).

## [0.1.0] - Milestone 1
- Modular monolith backend on NestJS 11 + Drizzle ORM + `better-sqlite3` (WAL + CAS) + `bpmn-engine` v26 + `@bpmn-io/feelin` + `@basilos-ai/workbench-sdk`.
- OpenAPI contract exporter (`scripts/export-contract.mjs`).
