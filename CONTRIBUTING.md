# Contributing to `workbench-oa-approval`

## 1. Workflow: Issue -> Branch -> PR -> CI -> Review
1. **Create or link a GitHub Issue** describing the scope, acceptance criteria, and non-goals.
2. **Branch from the active base branch** using clear prefixes:
   - `feat/<short-name>` for features
   - `fix/<short-name>` for bug fixes
   - `chore/<short-name>` for governance, CI, or tooling
   - `docs/<short-name>` for documentation-only changes
3. **Check `AGENTS.md` and `docs/governance/engineering-standards.md`** before making architectural or UI changes.
4. **Keep commits focused** with clear messages and accurate git author identity.
5. **Open a PR** using `.github/PULL_REQUEST_TEMPLATE.md`, linking `Closes #<issue-number>`.

## 2. Local Development & Verification Commands

### Backend (repo root)
```bash
npm ci
npm run lint
npm run typecheck
npm run build
npm test
node scripts/export-contract.mjs --output /tmp/oa-contract.json
npm run app:zip
```

### Frontend (`frontend/`)
```bash
cd frontend
npm ci
npm run lint:code
npm run lint:design
npm run typecheck
npm run build
```

### End-to-End (repo root)
```bash
npx playwright test
```

## 3. Definition of Done
- Backend `lint`, `typecheck`, `build`, `test` pass.
- Frontend `lint:code` (ESLint), `lint:design` (`check-design-system.mjs`), `typecheck`, `build` pass.
- Playwright E2E passes with zero console/page errors when UI or API behavior is touched.
- Temporary databases, logs, and screenshots are excluded from `git status` before committing.
- PR description accurately separates verified checks from unverified environments (e.g., live Workbench staging or Docker runtime if daemon is unavailable).
