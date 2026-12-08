# Component Contracts (`workbench-oa-approval`)

## 1. Approved L2 Primitives (`frontend/src/components/ui/`)
Pages (`src/pages/*`), feature components (`src/components/*`), and studio modules (`src/studio/*`) MUST compose these primitives rather than raw HTML form/table elements:

| Need | Approved Component | Prohibited Raw HTML / Pattern |
|---|---|---|
| Data table | `Table`, `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell` + TanStack Table | `<table>`, `<thead>`, `<tbody>`, `<tr>`, `<td>` |
| Dropdown select | `Select`, `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem` | `<select>`, `<option>` |
| Checkbox | `Checkbox` | `<input type="checkbox">` |
| Range slider | Radix Slider (add via shadcn if needed) | `<input type="range">` |
| Buttons & Badges | `Button`, `Badge`, `StatusBadge` | Custom ad-hoc hex-colored `<button>` |
| Centered modal | `Dialog`, `DialogContent`, `DialogHeader`, `DialogFooter`, `DialogTitle`, `DialogDescription` | Custom fixed centered overlay divs |
| Slide-over drawer | `Sheet`, `SheetContent`, `SheetHeader`, `SheetTitle` | Custom fixed side overlay divs |
| Tabs | `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent` | Custom tab state bars without ARIA roles |
| Text inputs | `Input`, `Textarea` | Unstyled `<input>` / `<textarea>` |
| Date picker | `DatePicker`, `Calendar`, `Popover`, `RjsfDateWidget` | Native `<input type="date">` in RJSF forms |
| Confirm modal | `ConfirmDialog` | `window.confirm()` / `window.alert()` |
| Toast feedback | `Toaster` + `toast` from `sonner` | Inline-only silent mutations without feedback |

## 2. L3 Reusable Composite Components (`frontend/src/components/composite/`)
Before writing any modal, drawer, picker, empty state, or 403 screen in a page, reuse these L3 composites:

- `FormDialog` (`composite/FormDialog.tsx`): Centered modal (`sm|md|lg`) with fixed Header, independently scrollable Body (`min-h-0 flex-1 overflow-y-auto`), and Sticky Footer (`取消` + primary submit button with loading state).
- `FormDrawer` (`composite/FormDrawer.tsx`): Right-side drawer based on `Sheet` enforcing the same Header–ScrollBody–StickyFooter contract.
- `MemberGroupPicker` (`composite/MemberGroupPicker.tsx`): Searchable user & user-group selector with top Selected Chips Bar, clear-all button, and empty states. Replaces all raw checkbox lists.
- `EmptyState` (`composite/EmptyState.tsx`): Restrained centered empty state with icon, title, optional description, and optional action button.
- `AccessDeniedState` (`composite/AccessDeniedState.tsx`): Standardized 403 permission-denied screen with guidance and primary return action.
- `DataTablePagination` (`composite/DataTablePagination.tsx`): Standardized L3 table pagination bar with total count, page-size selector (`10`/`20`/`50`), numbered pages with ellipsis truncation, prev/next buttons, and quick page jump. Replaces ad-hoc prev/next pagination bars.

## 3. Domain Composites & Formatters
- `AppShell` (`frontend/src/components/AppShell.tsx`): Collapsible grouped sidebar navigation (`日常办公` / `管理后台`), `h-14 shrink-0` top bar, and dual layout mode (`Content Layout` vs `Workspace Layout`).
- `InstanceDetailSheet` (`frontend/src/components/InstanceDetailSheet.tsx`): Approval detail drawer with formatted form summary, vertical approval timeline, comments, and `同意` / `驳回` / `转交` / `撤回` actions.
- `StatusBadge` (`frontend/src/components/StatusBadge.tsx`): Unified status badge mapping (`pending`, `approved`, `rejected`, `withdrawn`, `active`, `draft`, `enabled`, `disabled`).
- `audit-formatter.ts` (`frontend/src/lib/audit-formatter.ts`): Translates raw audit `action`, `targetType:targetId`, `afterJson`, and task `status`/`taskType` into human-readable Chinese labels.

## 4. Static Gate Enforcement (`npm run lint:design`)
`frontend/scripts/check-design-system.mjs` scans `src/pages`, `src/components`, and `src/studio`, blocking:
- `raw-table`, `raw-select`, `raw-checkbox`, `raw-range`
- `hardcoded-color` (`#hex`, `rgb(...)`, `rgba(...)`)
- `harsh-border` (`border-black`)
- `layout-calc-vh` (`h-[calc(100vh-...)]`)
- `layout-min-h-640` (`min-h-[640px]`)
