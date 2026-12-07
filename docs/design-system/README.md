# Design System (`workbench-oa-approval`)

This directory is the single source of truth for UI architecture, semantic tokens, component contracts, page patterns, and visual acceptance.

## 1. 4-Layer Architecture
| Layer | Stack / Source | Responsibility |
|---|---|---|
| **L1 — Design Tokens & Theme** | Tailwind CSS v4 (`@theme inline`, `:root`, `.dark` in `frontend/src/index.css`) + `workbench-theme.ts` | Semantic color, border, radius, and light/dark theme variables |
| **L2 — UI Primitives & Icons** | `shadcn/ui` (`frontend/src/components/ui/*`) + Radix UI + `lucide-react` | Accessible, keyboard-safe primitives (`Button`, `Select`, `Table`, `Sheet`, `Tabs`, `Checkbox`, `Input`, `Badge`, `Card`) |
| **L3 — Blocks & Domain Engines** | `shadcn` Dashboard layout (`AppShell`) + `@tanstack/react-table` + `@tanstack/react-query` + `@rjsf/shadcn` | Data tables, server-state caching, dynamic JSON Schema forms |
| **L4 — OA Page Patterns & Impeccable** | `docs/design-system/page-patterns.md` + `docs/product/experience-contract.md` | Crisp visual hierarchy, low-contrast borders, progressive disclosure, responsive density |

## 2. Conflict Resolution Priority
When visual or interaction questions arise, resolve in this exact order:
1. `docs/product/experience-contract.md` (business correctness, wording, progressive disclosure)
2. `docs/design-system/ui-design-spec.md` & `component-contracts.md` (tokens, borders, approved primitives)
3. Upstream `shadcn/ui` & `@rjsf/shadcn` conventions

## 3. Automated Enforcement
`frontend/scripts/check-design-system.mjs` (`npm run lint:design`) enforces objective violations (raw HTML `<table>`/`<select>`/checkbox/range, hardcoded hex/rgb colors, `border-black`).
