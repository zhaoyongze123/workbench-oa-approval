# Product & Release Acceptance Guide (`workbench-oa-approval`)

Acceptance is strictly tiered. Passing a lower tier MUST NEVER be reported as passing a higher tier.

## Tier 1: Local Source & Automated Verification
- Backend: `npm run lint && npm run typecheck && npm run build && npm test`
- Contract & App ZIP: `node scripts/export-contract.mjs --output /tmp/oa-contract.json && npm run app:zip`
- Frontend: `cd frontend && npm run lint:code && npm run lint:design && npm run typecheck && npm run build`
- E2E: `npx playwright test` (real backend + SQLite + built frontend in Chromium, 0 console/page errors)

## Tier 2: Containerized Runtime Verification
Must be run against a running Docker daemon:
1. `docker compose build && docker compose up -d`
2. Verify `GET /healthz` (or app root) responds `200`.
3. Create/update data, restart container (`docker compose restart`), and verify SQLite volume persistence.
4. Verify `NODE_ENV=production` rejects `OA_DEV_AUTH` and `OA_SEED_DEMO`.

## Tier 3: Live Workbench Staging Verification
Must be run inside the target Workbench environment (`https://workbench.tyrion.cloud` or staging):
1. Import generated `OA_Approval_app_v1.0.0.zip` (`schemaVersion: 2`).
2. Verify Workbench iframe browser authentication & user sync webhook.
3. Verify light/dark theme synchronization (`workbench-theme.ts`).
4. Verify all 8 Agent Actions (`oa.template.list`, `oa.approval.list`, `oa.approval.create`, `oa.approval.get`, `oa.approval.decide`, `oa.approval.transfer`, `oa.approval.withdraw`, `oa.notification.list`) end-to-end.
