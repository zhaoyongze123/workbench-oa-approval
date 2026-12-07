# Page Patterns (`workbench-oa-approval`)

## 1. Global Shell (`AppShell`)
- Left collapsible sidebar (`240px` expanded / `64px` collapsed on desktop; `Sheet` drawer on mobile).
- Sticky top header (`h-14 border-b bg-background/95`) with sidebar toggle, breadcrumb, and dev-only identity switcher (hidden in production).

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
