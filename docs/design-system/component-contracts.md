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
- `ConditionRuleBuilder` (`composite/ConditionRuleBuilder.tsx`): Reusable L3 condition tree editor wrapping `react-querybuilder` via shadcn/ui `controlElements` (`Select`, `Input`, `DatePicker`, `Button`), pure AST adapters (`oaGroupToRqb` / `rqbToOaGroup`), and typed operators per field type (`text`, `number`, `date`, `boolean`, `select`, `multiselect`, `user`). Shared by Form Studio linkage rules and Workflow Studio condition branches while keeping execution semantics independent.
- **Shared Pure-TS Rule Engine** (`src/shared/form-rules/`): Single authoritative rule & formula evaluator shared by NestJS backend and React frontend, supporting Condition–Action rules (`x-oa.rules`), legacy `x-oa.linkage` compatibility, topological dependency ordering, deterministic conflict resolution, and 3 hidden-value policies.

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

## 5. Frontend Layout, Container Query & Mixed-Size DnD Contracts
1. **Flex/Grid Text Overflow & Zero-Squeeze Actions**:
   - Any Flex/Grid row containing dynamic titles or labels MUST set `min-w-0` on the text wrapper and `truncate` on the title, with `shrink-0 whitespace-nowrap` on adjacent icons/badges.
   - Multi-button card toolbars (`整行/半行`、上移/下移、复制、删除) in canvas editors MUST float outside the text flow (`absolute -top-3 right-2`) or occupy a dedicated non-shrinking action row; never squeeze field titles into vertical character wrapping.
2. **Container-Query Responsive Grids (`form-grid-layout.ts`)**:
   - Multi-column form layouts MUST respond to the container's actual available width via Tailwind v4 `@container` + `@lg:col-span-6` (`512px` threshold) rather than browser viewport breakpoints (`md:`).
   - Design Canvas (`FormCanvas`), Real Preview, and Runtime Approval Form (`GridObjectFieldTemplate`) MUST share `frontend/src/lib/form-grid-layout.ts` as the single layout source of truth.
3. **`@dnd-kit` Mixed-Size Grid Sortable Contract**:
   - **Translate Only**: Use `CSS.Translate.toString(transform)` instead of `CSS.Transform.toString(transform)` so sorting mixed `col-span-12` and `col-span-6` items never injects `scaleX`/`scaleY` stretching.
   - **No `transition-all` Conflicts**: Never apply `transition-all` to sortable cards (it conflicts with `@dnd-kit`'s inline `transform`/`transition`); restrict CSS transitions to `transition-[border-color,box-shadow,background-color]`.
   - **Measurement & Collision**: Configure `DndContext` with `measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}` and pointer-first collision detection (`pointerWithin` → `rectIntersection` → `closestCenter`) + `KeyboardSensor` (`sortableKeyboardCoordinates`).
   - **DragOverlay & Placeholder**: Render a fixed-width, non-deforming `<DragOverlay>` preview (`FieldVisualPreview`) while keeping the source slot as a dashed placeholder (`border-dashed`) and showing a directional drop indicator line on the hovered target.

## 6. 审批详情复合组件契约

- `BusinessDetailDrawer`：`title/status/identity/children/footer` 插槽，负责 Header–ScrollBody–Footer 的布局与关闭行为；不查询 API、不推断权限。
- `ApprovalFormReadout`：接收表单数据、申请版本 schema/uiSchema、字段权限、可编辑字段集合和成员名称解析器。按定义顺序展示只读值，隐藏字段不能显示，当前环节可编辑字段交回 RJSF。
- `FileAttachmentList`：共享文件呈现与预览；文件名完整换行，类型与大小为次级元数据；预览、下载、可选移除动作显式可达。上传编辑和详情共用同一实现。
- `ApprovalProgress`：接收详情快照、节点名映射和成员解析器；从真实任务与审计事件构建有序记录，保留每条任务和退回轮次，不请求额外历史或维护竞争状态。
- `ApprovalConversation`：受控评论文本与发送事件，局部状态只负责输入区域展开。评论不会被隐式转为审批意见。
- `ApprovalDecisionBar`：受控审批意见、忙碌/错误状态及主次动作插槽；调用方决定权限、确认流程及提交。组件不含审批业务规则。

阅读详情中，业务标题、正文和文件名允许换行，作为通用 `truncate` 规范的显式例外；使用 `min-w-0` 与独立动作区域保证不溢出。

L3 组件复用只证明组件层契约得到复用；复杂业务组合仍需按[领域模式契约](domain-patterns/README.md)验证真实样本、状态组合和下游闭环。基础组件或单个 Storybook story 不能替代复合流程验收。
