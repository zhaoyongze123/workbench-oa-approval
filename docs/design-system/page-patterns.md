# Page Patterns (`workbench-oa-approval`)

## 1. Global Shell & Dual Page Layouts (`AppShell`)
- Outer shell locks to exact viewport height: `flex h-dvh overflow-hidden bg-background text-foreground`.
- Left collapsible sidebar (`240px` expanded / `64px` collapsed on desktop) with `shrink-0 overflow-hidden` and internal `<nav className="min-h-0 flex-1 overflow-y-auto">`.
- Right column (`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden`) contains a fixed `h-14 shrink-0` header and one of two layout modes:
  1. **Content Layout (`data-layout="content"`)** — Used by list, form-submission, inbox, analytics, and admin pages (`/`, `/new`, `/notifications`, `/templates`, `/admin/*`):
     - `<main data-layout="content" className="min-h-0 flex-1 overflow-y-auto">` wraps `<div className="mx-auto max-w-6xl p-6"><Outlet /></div>`.
     - Normal single vertical scroll inside `<main>`; never clipped or locked.
  2. **Workspace Layout (`data-layout="workspace"`)** — Used by full-bleed editors (`/templates/:id/studio` Form Studio & Workflow Studio):
     - `<main data-layout="workspace" className="flex min-h-0 flex-1 flex-col overflow-hidden"><Outlet /></main>`.
     - No `max-w-6xl` width cap, no outer `p-6`, and no outer scrollbar.
     - Studio header & toolbars use `shrink-0`; only leaf panels (`ControlPalette`, `FormCanvas`, `FieldInspector`, FlowGram canvas, `NodeConfigDrawer`) use `min-h-0 flex-1 overflow-y-auto` so each panel scrolls independently.
     - **Prohibited**: `h-[calc(100vh-...)]` double-subtraction, `min-h-[640px]` forcing viewport overflow, hiding scrollbars via CSS, or disabling scroll on Content Layout pages.

## 2. List + Filter + Detail Drawer (`WorkbenchPage`)
- Top filter toolbar: scope tabs (`待我审批` / `我发起的` / `我已处理` / `全部`), server-side search `Input`, status `Select`, and primary `发起审批` CTA.
- Main content: `TanStack Table` wrapped in `shadcn/ui` `Table` with skeleton loading state and empty state.
- Row click opens `InstanceDetailSheet` on the right without losing list scroll or filter state.

## 3. Multi-Tab Configuration Workbench (`TemplatesPage`)
- Compact template selector list on the left + 4-tab editor on the right (`基本信息`, `表单设计`, `流程设计`, `版本历史`).
- **表单设计**: 3-panel Form Builder (field palette / canvas / property inspector) with lossless JSON Schema mode toggle.
- **流程设计**: Vertical visual flow designer with stage cards, approver rule selector (`指定成员` / `直属主管` / `按角色`), countersign/or-sign mode, and structured condition builder (raw FEEL behind advanced toggle).
- Explicit header action bar: `保存草稿` (isolated draft) and `发布版本` (CAS `lock_version` protected).

## 4. Dynamic Form Submission (`NewApprovalPage`)
- Template `Select` + `@rjsf/shadcn` form rendered from the published template's JSON Schema.
- Preserves `idempotencyKey` across validation/network retries until submission succeeds or template changes.

## 5. Notifications Inbox (`NotificationsPage`)
- Clean list of in-app notifications with unread indicator, timestamp, and mark-as-read action.
