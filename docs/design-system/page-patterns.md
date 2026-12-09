# Page Patterns (`workbench-oa-approval`)

## 1. Global Shell & Dual Page Layouts (`AppShell`)
- Outer shell locks to exact viewport height: `flex h-dvh overflow-hidden bg-background text-foreground`.
- Left collapsible sidebar (`240px` expanded / `64px` collapsed on desktop) with `shrink-0 overflow-hidden`, grouped into **日常办公** (`审批工作台`, `发起审批`, `站内信`) and **管理后台** (`模板管理`, `用户管理`, `统计分析`, `权限管理`, `系统设置`).
- **Single Primary CTA Rule**: Do not repeat the same primary CTA (`发起审批`) across sidebar, topbar, and page header simultaneously.
- Right column (`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden`) contains a fixed `h-14 shrink-0` header and one of two layout modes:
  1. **Content Layout (`data-layout="content"`)** — Used by list, form-submission, inbox, analytics, and admin pages (`/`, `/new`, `/notifications`, `/templates`, `/admin/*`):
     - `<main data-layout="content" className="min-h-0 flex-1 overflow-y-auto">` wraps `<div className="mx-auto max-w-6xl p-6"><Outlet /></div>`.
     - **Single Padding Ownership**: `AppShell` owns `mx-auto max-w-6xl p-6`; child pages MUST NOT add another outer `mx-auto max-w-6xl p-6` wrapper.
     - Normal single vertical scroll inside `<main>`; never clipped or locked.
  2. **Workspace Layout (`data-layout="workspace"`)** — Used by full-bleed editors (`/templates/:id/studio` Form Studio & Workflow Studio):
     - `<main data-layout="workspace" className="flex min-h-0 flex-1 flex-col overflow-hidden"><Outlet /></main>`.
     - No `max-w-6xl` width cap, no outer `p-6`, and no outer scrollbar.
     - Studio header & toolbars use `shrink-0`; only leaf panels (`ControlPalette`, `FormCanvas`, `FieldInspector`, FlowGram canvas, `NodeConfigDrawer`) use `min-h-0 flex-1 overflow-y-auto` so each panel scrolls independently.
     - **Prohibited**: `h-[calc(100vh-...)]` double-subtraction, `min-h-[640px]` forcing viewport overflow, hiding scrollbars via CSS, or disabling scroll on Content Layout pages.

## 2. List + Filter + Detail Drawer (`WorkbenchPage`)
- Top filter toolbar: scope tabs (`待我审批` / `我已审批` / `我发起的` / `全部可见`), server-side search `Input`, status `Select`.
- Main content: `TanStack Table` wrapped in `shadcn/ui` `Table` with skeleton loading state, `EmptyState` with CTA, and `DataTablePagination` below the table.
- Row click opens `InstanceDetailSheet` on the right without losing list scroll or filter state.

## 3. Multi-Tab Configuration Workbench (`TemplateStudioPage`)
- Header action bar: `返回` (with dirty-state guard), template title + metadata badges, 4-tab switcher (`表单设计`, `流程设计`, `高级设置`, `版本历史`), `保存草稿`, and `发布版本` (with `ConfirmDialog`).
- **表单设计**: 3-panel Form Builder (field palette / canvas / property inspector); technical keys and raw JSON Schema stay behind an explicit advanced/developer toggle. Design Canvas, Real Preview, and Runtime Approval Form MUST share `frontend/src/lib/form-grid-layout.ts` (`@container` + `@lg:col-span-6`) so full-width/half-width layout and narrow-container single-column degradation behave identically everywhere.
- **流程设计**: FlowGram Fixed Layout visual flow designer with stage cards, approver rule selector, countersign/or-sign mode, and structured condition builder (raw FEEL behind advanced toggle).

## 4. Dynamic Form Submission (`NewApprovalPage`)
- Left template gallery (no internal version tags or raw codes) + right `@rjsf/shadcn` form rendered from the published template's JSON Schema + human-readable flow preview.
- Preserves `idempotencyKey` across validation/network retries until submission succeeds or template changes.

## 5. Admin Governance Pages (`/templates`, `/admin/*`)
- Protected by route-level admin capability check (`AccessDeniedState` for unauthorized members).
- Short/medium config flows (`新建模板`, `新建/编辑用户组`, `配置发起权限`, `停用用户处置`) MUST use `FormDialog` + `MemberGroupPicker` (never narrow `Sheet` + raw checkboxes).
- Destructive actions (`删除用户组`, `批量停用`) MUST use `ConfirmDialog`.
- Audit tables MUST use `audit-formatter.ts` instead of raw backend action strings or JSON.

## 6. 阅读型业务详情（Business Detail）

`BusinessDetailDrawer` 负责容器几何，`InstanceDetailSheet` 负责数据、权限和写操作，业务区块通过显式 props 组合。

| 区域 | 内容与宽度 | 滚动与响应 |
|---|---|---|
| 固定标题区 | 申请标题、当前状态、发起人、发起时间、完整记录入口 | 标题允许换行；无多余说明性副标题 |
| 申请信息 | 短字段以容器查询排列，长文本/明细整行；字段标签弱、值强 | 容器不足 512px 时单列；宽子表在自身区域横向滚动 |
| 相关附件 | 独立整行区，来源字段标签、完整文件名、类型/大小、预览/下载 | 文件名换行，动作保留可点击空间 |
| 审批进度 | 发起、实际任务、抄送、预计节点及最终状态的细线时间线 | 同节点重入仍保留独立任务，不跨轮次合并 |
| 评论与沟通 | 轻量输入和真实评论记录 | 随正文滚动 |
| 固定决策区 | 审批意见、快捷意见、协同动作、次要及主要决策 | `shrink-0`，窄屏按钮换行，不使用绝对定位覆盖正文 |

抽屉最大宽度 `max-w-3xl`，窄窗口全宽。表单编辑继续复用 RJSF；只读内容使用独立阅读呈现，不把禁用输入框当业务详情。

页面骨架和通用模式确定后，复杂领域仍需遵循[领域模式契约](domain-patterns/README.md)定义真实样本、复合流程及逐项验收证据；页面布局符合本规范不代表领域能力已完成。
