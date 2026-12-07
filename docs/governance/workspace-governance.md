# Workspace Governance (`workbench-oa-approval`)

## 1. Local Workspace Hygiene
- **Never commit runtime artifacts**: SQLite databases (`*.sqlite*`, `data/`), Playwright outputs (`test-results/`, `playwright-report/`), temporary contract exports (`/tmp/oa-contract.json`), or packaged app zips (`/tmp/OA_Approval_app_*.zip`) MUST stay outside git tracking.
- **Ignore rules**: Verify `.gitignore` excludes `dist/`, `node_modules/`, `frontend/dist/`, `test-results/`, `playwright-report/`, and `*.sqlite*`, while keeping `!.env.example` tracked.
- **Temp files**: Put scratch DBs and exported artifacts in `/tmp/` (e.g., `/tmp/oa-local-demo.sqlite`, `/tmp/oa-contract.json`) rather than inside the repository root.

## 2. Branch & Worktree Lifecycle
1. One active task = one Issue + one focused branch (`feat/*`, `fix/*`, `chore/*`, `docs/*`).
2. Delete merged local/remote feature branches promptly after PR merge.
3. Never commit with placeholder identities (always verify `git config user.name` and `user.email` match `zhaoyongze123 <zhaoyongze2023@163.com>`).

## 3. Pre-PR Cleanup Checklist
Before running `git commit` or `gh pr create`:
1. Run `git status -sb` and confirm no untracked temporary scripts, screenshots, or DB files exist in the working tree.
2. Confirm `.env` (secrets) is not staged; only `.env.example` may be committed.
3. Run the full local verification suite from `CONTRIBUTING.md` after the final edit.
