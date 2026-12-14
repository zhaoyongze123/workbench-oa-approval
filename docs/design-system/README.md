# Design System (`workbench-oa-approval`)

This directory is the single source of truth for **6-Layer Product & Frontend Design Governance**, semantic tokens, composite component contracts, page patterns, and visual acceptance.

## 1. 6-Layer Governance Architecture (L1–L6)

| Layer | Name | Source / Stack | Responsibility |
|---|---|---|---|
| **L6** | **Product Design（产品设计层）** | `docs/design-system/product-design-contract.md` | Business closure, zero technical leakage (no raw IDs/enums/JSON), role boundaries (403), destructive confirmations, dirty-state protection |
| **L5** | **Interaction Design（交互设计层）** | `docs/design-system/interaction-design.md` | Container decision matrix (`Popover` / `FormDialog` / `FormDrawer` / Page), Header–ScrollBody–StickyFooter contract, `MemberGroupPicker`, Toast feedback |
| **L4** | **Page Patterns（页面模式层）** | `docs/design-system/page-patterns.md` | `AppShell` dual layouts (`Content Layout` vs `Workspace Layout`), grouped sidebar IA, single padding ownership, single primary CTA |
| **L3** | **Composite Components（复合组件层）** | `frontend/src/components/composite/*` + `AppShell` + `InstanceDetailSheet` + `StatusBadge` + `audit-formatter.ts` + Storybook | Reusable business composites (`FormDialog`, `FormDrawer`, `MemberGroupPicker`, `EmptyState`, `AccessDeniedState`, `ConfirmDialog`) |
| **L2** | **UI Primitives（基础组件层）** | `shadcn/ui` (`frontend/src/components/ui/*`) + Radix UI + `lucide-react` + `sonner` | Accessible, keyboard-safe primitives (`Dialog`, `Sheet`, `Button`, `Select`, `Table`, `Tabs`, `Checkbox`, `Input`, `Badge`, `Card`, `DatePicker`, `Toaster`) |
| **L1** | **Design Tokens & Theme（视觉规范层）** | Tailwind CSS v4 (`@theme inline`, `:root`, `.dark` in `frontend/src/index.css`) + `workbench-theme.ts` | Semantic color, border, radius, and light/dark theme variables |

## 2. Conflict Resolution Priority

When visual, interaction, or product questions arise, resolve in this exact order:
1. `docs/design-system/product-design-contract.md` (L6: business closure, zero technical leakage, role boundaries)
2. `docs/design-system/interaction-design.md` & `page-patterns.md` (L5–L4: container choice, Header-Body-Footer, layout ownership)
3. `docs/design-system/ui-design-spec.md` & `component-contracts.md` (L3–L1: approved primitives, composite reuse, semantic tokens)
4. Upstream `shadcn/ui` & `@rjsf/shadcn` conventions

## 3. Automated Enforcement & Storybook

- `frontend/scripts/check-design-system.mjs` (`npm run lint:design`) scans `src/pages`, `src/components`, and `src/studio` for:
  - Raw HTML controls (`<table>`, `<select>`, `<input type="checkbox|range">`)
  - Hardcoded colors (`#hex`, `rgb(...)`, `rgba(...)`) and `border-black`
  - Layout anti-patterns (`h-[calc(100vh-...)]`, `min-h-[640px]`)
- `frontend/.storybook/` provides isolated Storybook stories and `npm run build-storybook` verification for all L3 composite components.
- `docs/design-system/product-maturity-engineering.md` defines **Product Maturity Engineering** (module-level maturity matrix, 7-dimension product review criteria, and PME-1 → PME-4 roadmap).
- `docs/design-system/micro-interaction-engineering.md` defines the **4-Layer Micro-Interaction & Semantic Icon Engineering System** (`Tokens → IconMotionProvider / MorphIcon / StatefulButton / CopyButton → Semantic Path-Animated SVG Icons → Business Adoption`).
- `docs/design-system/domain-patterns/README.md` refines the existing L3–L6 contracts for seven complex UI domains with minimum sample and acceptance evidence. It is not a new governance layer or a second progress ledger.
