# Design & UI Acceptance Matrix (`workbench-oa-approval`)

| Check Category | Verification Method | Pass Criteria |
|---|---|---|
| **Complex Domain Evidence Structure** | PR `Domain Evidence Matrix` + `node scripts/check-domain-evidence.mjs` | UI domain changes link a repository domain pattern and Issue; each claimed capability/format/boundary maps to a sample, test file, result, browser screenshot/video, status, and limitation. `未验证` is structurally allowed but is not product acceptance. |
| **Independent Product Review** | Reviewer inspects the real-sample PoC, tests, browser artifacts, role/state coverage, and limitations | Review confirms evidence covers the stated acceptance criteria. The structural CI gate and a passing test/build do not establish sample representativeness, visual quality, or business correctness. |
| **Static Design Gate** | `cd frontend && npm run lint:design` | 0 violations (`raw-table`, `raw-select`, `raw-checkbox`, `raw-range`, `hardcoded-color`, `harsh-border`) |
| **Code & Hook Quality** | `cd frontend && npm run lint:code` | 0 ESLint errors on `src/**/*.{ts,tsx}` |
| **Type Safety & Bundle** | `cd frontend && npm run typecheck && npm run build` | Clean `tsc -b` & Vite production build |
| **Visual Hierarchy** | Screenshot inspection (`1440px` desktop & `390px` mobile) | Low-contrast `--border` hairlines (no harsh black boxes), no subtitles under page titles, balanced density |
| **Theme Compatibility** | Light (`:root`) & Dark (`.dark`) toggle | All text, inputs, badges, and borders maintain legible contrast |
| **Real E2E Flow** | `npx playwright test` | Submit, approve/reject, template draft/publish, notifications pass with 0 console/page errors; CI retains available screenshots and failure traces/videos for 7 days from public/synthetic fixtures. Artifact retention does not perform visual review. |
| **Mixed-Size Grid & DnD Regression** | `e2e/form-studio-layout-dnd.spec.ts` + video/screenshots | Zero card overlap, single-line long title truncation, no `scale` transform during drag, container-width `< 512px` stacks to 1 col, undo/redo restores layout & order |
| **Form Rules E2E & Backend Consistency** | `e2e/form-rules-end-to-end.spec.ts` + `test/form-rules-engine.spec.ts` | No-code condition builder -> preview -> publish -> submit with hidden required field succeeds on backend; stage permissions cannot be bypassed |
| **Keyboard & A11y** | Keyboard drag (`KeyboardSensor`) + `aria-label` + `focus-within` | Icon buttons labeled, floating toolbars keyboard-reachable, sortable handles support Space/Arrow sorting |
