# Design & UI Acceptance Matrix (`workbench-oa-approval`)

| Check Category | Verification Method | Pass Criteria |
|---|---|---|
| **Static Design Gate** | `cd frontend && npm run lint:design` | 0 violations (`raw-table`, `raw-select`, `raw-checkbox`, `raw-range`, `hardcoded-color`, `harsh-border`) |
| **Code & Hook Quality** | `cd frontend && npm run lint:code` | 0 ESLint errors on `src/**/*.{ts,tsx}` |
| **Type Safety & Bundle** | `cd frontend && npm run typecheck && npm run build` | Clean `tsc -b` & Vite production build |
| **Visual Hierarchy** | Screenshot inspection (`1440px` desktop & `390px` mobile) | Low-contrast `--border` hairlines (no harsh black boxes), no subtitles under page titles, balanced density |
| **Theme Compatibility** | Light (`:root`) & Dark (`.dark`) toggle | All text, inputs, badges, and borders maintain legible contrast |
| **Real E2E Flow** | `npx playwright test` | Submit, approve/reject, template draft/publish, notifications pass with 0 console/page errors |
