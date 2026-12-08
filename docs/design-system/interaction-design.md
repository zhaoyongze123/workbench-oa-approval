# Interaction Design Contract (L5 — 交互设计层契约)

> **定位**：统一全站交互容器选型、表单弹窗/抽屉结构、人员选择器、操作反馈与脏状态拦截规则，消除同一系统内交互模式割裂的问题。

---

## 1. 交互容器决策矩阵（Container Decision Matrix）

| 场景特征 | 选用容器 | 禁止做法 |
|---|---|---|
| 轻量筛选、日期选择、快捷操作菜单（< 5 项） | `Popover` | 用整页或全高 `Sheet` |
| 短/中表单、权限范围配置、用户组创建、停用待办处置、二次确认 | **`FormDialog`（居中模态框）** / `ConfirmDialog` | 用全高右侧 `Sheet` 承载 2–4 个字段导致大面积留白 |
| 长详情查阅、审批轨迹+评论+操作栏、复杂多字段编辑 | **`FormDrawer`（右侧抽屉）** / `InstanceDetailSheet` | 在窄 `Dialog` 中塞入多段长内容与时间线 |
| 复杂多栏画布、三栏设计器、长篇独立工作区 | 独立页面（`Workspace Layout` 或 `Content Layout`） | 在弹窗内嵌套复杂流程画布 |

---

## 2. 弹窗与抽屉结构契约（Header – ScrollBody – StickyFooter）

所有表单类弹窗（`FormDialog`）与抽屉（`FormDrawer`）必须严格遵守三段式结构：

1. **Header（`shrink-0 border-b`）**：明确标题 + 可选简短说明 + 右上角关闭按钮；高度固定，不随内容滚动。
2. **Body（`min-h-0 flex-1 overflow-y-auto`）**：唯一可滚动区域；外层容器限制最大视口高度（如 `max-h-[85dvh]`），长列表不会将按钮顶出屏幕。
3. **Sticky Footer（`shrink-0 border-t bg-card`）**：固定贴底，按钮右对齐，**成对出现**「取消（`variant="outline"`）」与「主操作（`variant="default"` 或 `destructive`）」；提交中显示加载态并禁用重复点击。
   - **禁止**：将单行全宽黑色提交按钮直接放在滚动表单体内部。

---

## 3. 成员与用户组选择器规范（`MemberGroupPicker`）

- 所有需要选择**成员**或**用户组**的场景（发起权限配置、用户组编辑、自选审批人、审批转交等），统一使用 `MemberGroupPicker`。
- **必须具备**：
  1. 顶部**已选标签栏（Selected Chips Bar）**：展示已选成员/用户组徽标，支持一键移除与「清空」。
  2. 实时**搜索框**：按姓名、邮箱或组名过滤。
  3. 清晰的**Tab 切换**（「成员」/「用户组」或仅成员模式）。
  4. **友好的空态提示**：当用户组数量为 0 或无搜索结果时，显示可读引导文案（**禁止**渲染空白边框盒子）。
  5. **禁止**在业务页面手写裸 `<Checkbox>` 列表。

---

## 4. 状态反馈与操作效率规范

- **统一 Toast 反馈（`sonner`）**：所有异步写操作（保存设置、保存草稿、发布版本、同意/驳回/转交/撤回、标为已读、增删改用户组、配置权限）成功后必须触发 `toast.success(...)`；失败触发 `toast.error(...)` 或就地错误条。
- **表单占位符与必填提示**：`Select` 组件必须配置明确的 `placeholder`（如 `请选择请假类型`），严禁出现空白选择框。
- **表单提交防呆**：`FormDialog` / `FormDrawer` 在 `submitting` 时禁用提交按钮并展示 `处理中…`；`NewApprovalPage` 维持 `idempotencyKey` 防止网络重试重复建单。

---

## 5. 画布表单卡片与混合尺寸拖拽交互规范

- **接近真实表单的卡片呈现**：Form Studio 画布字段卡片应展示控件的拟真预览（`FieldVisualPreview`，`pointer-events-none`），仅保留字段标题、必填 `*` 与必要的规则徽标（`公式`/`联动`），去除冗余控件类型徽标与“点击右侧配置”等模板化废话。
- **浮动操作条**：字段快捷操作（`整行`/`半行`切换、上移、下移、复制、删除）置于卡片右上角悬浮工具条中，仅在选中或悬停/聚焦时显示，拖拽中自动隐藏。
- **明确拖拽反馈**：拖起时原位保留虚线占位槽；悬停目标卡片时根据整行/半行显示清晰的上/下或左/右插入指示线；`<DragOverlay>` 保持固定宽度与真实预览形态，禁止出现拉伸、闪烁或遮挡相邻卡片的异常位移。

---

## 6. 前端工程实施标准（动效 / 状态 / 性能 / 可访问性）

- **动效（Motion）**：仅对 `transform`、`opacity`、`border-color`、`box-shadow` 做 GPU 合成友好过渡，严禁 `transition-all`；尊重系统 `prefers-reduced-motion` 降级偏好，拖拽落位动画保持短促（≤ 200ms）。
- **状态管理（State & Undo）**：画布类编辑器的所有结构变更（新增、删除、移动、宽度切换、属性修改）必须通过单一不可变提交函数进入有界撤销/重做栈（如 `past`/`future` 30 步上限），禁止绕过历史栈直接修改局部状态。
- **渲染性能（Rendering Performance）**：列表与画布渲染使用稳定的业务唯一键（如 `item.key`，禁止数组下标）；Schema 解析与联动计算通过 `useMemo` 缓存，避免拖拽悬停高频重算整棵表单树。
- **可访问性（Accessibility）**：拖拽手柄提供语义化 `aria-label`（如 `拖拽排序 {title}`）与 `touch-none`，并配合 `KeyboardSensor` 支持键盘排序；所有图标按钮必须有 `aria-label`，浮层工具条支持 `group-focus-within` 键盘可达。

---

## 7. 表单动态联动规则双入口与执行语义规范

- **双入口无代码配置**：
  - **全局入口**：Form Studio 顶部「联动规则 (N)」按钮打开 `LinkageRulesDialog`（`FormDialog size="lg"`），左侧为规则列表（启停、自然语言摘要、循环/冲突/缺字段告警），右侧为嵌套 `ConditionRuleBuilder` + 多目标多动作编辑器 + 隐藏值策略。
  - **字段快捷入口**：`FieldInspector`「关联联动规则」展示影响当前选中字段的规则摘要与「+ 配置联动」快捷按钮，点击直达对应规则并预填目标字段；严禁在 280px 窄栏内硬塞嵌套条件树。
- **状态型 vs 数据型与确定性冲突**：
  - 状态型规则（`show`/`hide`/`require`/`optional`/`readonly`/`editable`）按条件命中/未命中实时声明式重算并恢复；数据型规则（`setValue`/`clearValue`）与公式按真实依赖拓扑顺序执行，避免脏读。
  - 冲突优先级：`hide > show`、`require > optional`、`readonly > editable`，且环节 `fieldPermissions` 为最高权威上限，动态联动不得突破权限边界。
- **隐藏字段值策略**：支持 `clearOnSubmit`（新规则默认推荐）、`clearOnHide`（隐藏时立即清空）与 `preserve`（历史 `x-oa.linkage` 默认兼容语义）。
