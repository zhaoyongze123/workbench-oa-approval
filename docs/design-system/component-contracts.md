# Component Contracts (`workbench-oa-approval`)

## 1. Approved Primitives (`frontend/src/components/ui/`)
Pages (`src/pages/*`) and feature components (`src/components/*`) MUST compose these primitives rather than raw HTML form/table elements:

| Need | Approved Component | Prohibited Raw HTML |
|---|---|---|
| Data table | `Table`, `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell` + TanStack Table | `<table>`, `<thead>`, `<tbody>`, `<tr>`, `<td>` |
| Dropdown select | `Select`, `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem` | `<select>`, `<option>` |
| Checkbox | `Checkbox` | `<input type="checkbox">` |
| Range slider | Radix Slider (add via shadcn if needed) | `<input type="range">` |
| Buttons & Badges | `Button`, `Badge`, `StatusBadge` | Custom ad-hoc hex-colored `<button>` |
| Slide-over detail | `Sheet`, `SheetContent`, `SheetHeader`, `SheetTitle` | Custom fixed overlay divs |
| Tabs | `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent` | Custom tab state bars without ARIA roles |
| Text inputs | `Input`, `Textarea` | Unstyled `<input>` / `<textarea>` |
| Date picker | `DatePicker`, `Calendar`, `Popover`, `RjsfDateWidget` | Native `<input type="date">` in RJSF forms |
| Confirm modal | `ConfirmDialog` | `window.confirm()` / `window.alert()` |

## 2. Domain Composite Components
- `AppShell` (`frontend/src/components/AppShell.tsx`): Collapsible sidebar navigation, `h-14 shrink-0` top bar with breadcrumb/role switcher, and dual layout mode (`Content Layout` with `max-w-6xl` single scroll vs `Workspace Layout` with `h-dvh` + `min-h-0` + independent panel scroll).
- `InstanceDetailSheet` (`frontend/src/components/InstanceDetailSheet.tsx`): Approval detail drawer with form data summary, vertical approval timeline, and `同意` / `驳回` / `转交` / `撤回` actions.
- `StatusBadge` (`frontend/src/components/StatusBadge.tsx`): Unified status badge mapping (`pending`, `approved`, `rejected`, `withdrawn`, `active`, `draft`).

## 3. Static Gate Enforcement (`npm run lint:design`)
`frontend/scripts/check-design-system.mjs` blocks:
- `raw-table`, `raw-select`, `raw-checkbox`, `raw-range`
- `hardcoded-color` (`#hex`, `rgb(...)`, `rgba(...)`)
- `harsh-border` (`border-black`)
