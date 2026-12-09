# 七类复杂组件设计与验收闭环审计

审计基线：工作树 HEAD `724df54`（PR #85 的提交），其父提交为 `a17e8c1`。截至本次只读核对，PR #85 在 GitHub 仍为 OPEN，目标分支是 `main`；#86 描述的“先合并 #85”依赖尚未完成。本文只记录规范、源码和可定位验收证据，不把功能存在、自动化用例通过或 PR 中的自述等同于产品验收通过。

## 总体发现

- L3–L6 已有通用原则和部分具体领域约束：详情抽屉、表格/分页、设置脏状态、表单拖拽与流程规则较明确。七类组件的能力清单、样本要求和“能力声明 → 测试 → 浏览器产物 → 独立审阅”映射尚未形成统一契约。
- Storybook 仅有 `StatusBadge`、通用复合组件及 `DataTablePagination` 等 7 个 stories；文件预览/上传、业务详情、系统设置、完整数据表格、表单设计器和流程设计器没有领域 story。CI 当前也没有 `build-storybook` 步骤或截图/视频 artifact 上传步骤。
- 文件预览是最高优先级缺口：源码用 Mammoth 转语义 HTML 并净化，不能据此声称 Word 页面排版保真；现有 Playwright 预览断言覆盖 CSV 与 PNG，后端单测中的 DOCX 是伪造字节并只验证下载/内联头行为。未发现真实复杂 Word 样本 PoC 或浏览器视觉对照。
- #85 的审批详情有最完整的组件契约与浏览器场景描述；PR 正文声称使用真实 NestJS API 与隔离 SQLite、多角色和多尺寸验收，但本审计未重跑，生成的截图目录不属于仓库交付证据，且不代表生产/Workbench 验收。

## 分组件证据与差距

| 领域 | 现有设计/能力定义 | 源码与自动化证据 | Storybook / 样本与浏览器证据 | 本次审计发现 |
|---|---|---|---|---|
| 文件预览器 | `pme-six-tracks.md` Track 4 声明图片、PDF、文本、Office 预览；#74 写明图片缩放、PDF、文本/CSV、DOCX via Mammoth、XLSX/XLS via xlsx。未定义 Office 保真级别、分页/适宽、编码和关键错误场景的逐格式验收矩阵。 | `frontend/src/components/files/FilePreviewDialog.tsx` 实现图片缩放、PDF iframe、文本、CSV 表格、Mammoth HTML、Excel 多 Sheet；`file-utils.ts` 以扩展名分类。 | 无预览 story。`e2e/track4-attachments.spec.ts` 上传 CSV/PNG，断言 CSV 单元格、图片和缩放，保存截图；`test/track4-attachments.spec.ts` 的 DOCX 内容是 `PK\x03\x04fake-docx`，仅验证配置/下载行为。没有真实 Word 样本或 PoC 视觉对照。 | **部分实现、格式级浏览器证据缺失。** Word 是语义 HTML 重排，不是 Office 分页/版式复现。未覆盖真实多页图文 DOCX、表格/页眉页脚/分页、长 Unicode 文件名、损坏文件、拒绝访问、快速切换、多尺寸；图片缩放有源码与 PNG 场景，PDF/Excel/DOCX 没有对应真实浏览器样本证据。 |
| 上传器 | PME Track 4 目标提到拖拽、进度、格式/大小限制；`interaction-design.md` 有附件作为详情整行内容的通用交互说明，但没有独立上传器状态/错误/取消/多文件部分成功契约。 | `frontend/src/components/rjsf-widgets/AttachmentWidget.tsx` 读取动态设置、扩展名/大小校验、拖拽、逐个上传并显示整体上传中与错误；共享列表在 `FileAttachmentList.tsx`。 | 无 story。Track 4 E2E 通过 `setInputFiles` 上传 CSV/PNG 并预览，没有使用拖放，也未断言超限/不支持/空文件/网络失败、多文件中断等边界。 | **实现存在、能力声明超过证据。** 当前源码没有逐文件进度/取消；移除附件时吞掉删除失败。需由产品定义上传生命周期及失败后状态，再补与声明相符的浏览器证据。 |
| 业务详情 | `product-design-contract.md` 定义阅读→进度→决策、权限与真实任务记录；`interaction-design.md` 定义详情抽屉固定区与决策语义；`component-contracts.md` 第 6 节给出五个组件的职责边界；PR #85 描述沉淀该模式。 | `BusinessDetailDrawer`、`ApprovalFormReadout`、`ApprovalProgress`、`ApprovalConversation`、`ApprovalDecisionBar` 等源码位于 `frontend/src/components/`。 | 无 story。`e2e/approval-detail-ux.spec.ts` 覆盖版本快照、角色、长字段/子表/附件、状态动作和多视口截图。PR #85 正文称真实 API + 隔离 SQLite及人工检查截图；该声明未在本次重跑独立复核。样本由 E2E 创建，附件为文本/CSV。 | **七类中闭环证据最强，但非独立业务验收。** 契约和 E2E 较完整；无详情 Storybook。截图由测试生成，浏览器身份是开发测试用户；没有生产/Workbench 平台验收证据。格式预览证据仍继承 Track 4 的缺口。 |
| 系统设置 | `product-design-contract.md` 有全局脏状态保护；`pme-six-tracks.md` Track 5 列出 IA、恢复默认、健康状态等目标；`component-contracts.md` 仅有通用表格及控件规则，缺少设置页能力/字段到下游消费的逐项对照。 | `frontend/src/pages/SettingsAdminPage.tsx` 实现分类设置、按类保存/恢复、未保存切换拦截及文件管理入口；后端有 `src/settings/`。 | 无 story。`e2e/track5-settings.spec.ts` 通过界面验证改名、脏状态、恢复默认、备份，并生成截图；样本数据为测试设置和本地测试数据库。`test/track5-settings-maturity.spec.ts` 验证设置 API/运行时行为。 | **关键主流程有自动化证据，完整设置闭环仍需字段级映射。** E2E 不是生产系统样本验收；未看到每个设置项“保存值→消费位置→生效证据”的统一清单，也无 story。 |
| 数据表格 | `page-patterns.md` 定义工作台表格的 TanStack/shadcn、加载/空态/分页；`component-contracts.md` 定义 DataTablePagination 能力与审计格式化。缺少通用数据表格对列定义、排序/选择、空/错/加载、密度和键盘行为的完整契约。 | `frontend/src/pages/WorkbenchPage.tsx` 使用 TanStack Table；`AdminAttachmentManager.tsx` 和子表也使用共享 Table primitive。 | 只有 `DataTablePagination.stories.tsx`（分页栏，不含表格业务行/状态）。`e2e/track3-workbench.spec.ts` 覆盖页签计数、SLA、打开详情等代表场景，不构成表格所有能力验收。 | **有基础组件和局部页面模式，无领域级表格能力矩阵。** 目前 story 只证明分页组件可展示；未形成列表各状态、搜索/筛选、分页重置、权限可见性、窄屏及大量数据的可审阅样本证据。 |
| 表单设计器 | `interaction-design.md` 对字段拟真卡片、混合尺寸 DnD、拖拽反馈、撤销栈、键盘与联动语义有具体契约；`page-patterns.md` 定义三栏工作区和共享布局源。 | `frontend/src/studio/form/` 含 FormStudio、FormCanvas、控件目录、属性面板、校验器与联动规则；相关自动化位于 `e2e/form-studio-layout-dnd.spec.ts`、`e2e/form-rules-end-to-end.spec.ts`、`e2e/track2-studio-maturity.spec.ts`。 | 无 editor story。E2E 覆盖 DnD/布局、规则运行闭环、控件搜索与发布校验，截图只在运行时生成；使用合成模板与测试身份，未发现真实业务模板样本审阅记录。 | **交互规范具体、自动化覆盖点较多，领域 story 与样本审阅记录缺失。** 不能由这些测试推断完整设计器易用性或所有控件/规则组合已验收。 |
| 流程设计器 | `interaction-design.md` 对条件树、权限上限和详情流程记录有规定；`page-patterns.md` 定义工作区；`pme-six-tracks.md` Track 2 指出并行汇聚预览、自选范围及发布校验等目标。没有覆盖全部流程节点/分支语义的能力契约。 | `frontend/src/studio/workflow/` 含 WorkflowStudio、节点卡片、配置抽屉、校验器、FlowGram 适配；后端有 flow model/compiler。 | 无 editor story。`e2e/pme2-workflow-studio.spec.ts` 覆盖成员组选择、兜底人、退回策略、条件构建、保存发布及运行时退回；`e2e/track2-studio-maturity.spec.ts` 覆盖未配置节点提示。使用仓库种子模板/测试用户，不是外部业务流程样本审阅。 | **部分节点闭环有证据，设计器总体能力与边界样本未完整映射。** 并行汇聚预览、自选审批人范围等是路线图需求，现有 E2E 不证明它们已完成；无 editor story 和真实业务流程样本审阅记录。 |

## 治理入口与执行证据消费

- [Issue #3](https://github.com/zhaoyongze123/workbench-oa-approval/issues/3) 定义治理文档、前端 lint/design gate 和 CI；[Issue #5](https://github.com/zhaoyongze123/workbench-oa-approval/issues/5) 定义架构、死代码、安全及不变量自动化。它们建立工程治理基础，不要求七类组件逐能力提交样本和浏览器证据。
- [Issue #74](https://github.com/zhaoyongze123/workbench-oa-approval/issues/74) 的验收范围写有 DOCX/Excel 预览、上传与真实浏览器截图；[PR #75](https://github.com/zhaoyongze123/workbench-oa-approval/pull/75) 描述声称 Word/Excel 预览和“11/11 E2E、人工检查 4 张截图”。实际 `e2e/track4-attachments.spec.ts` 对预览的格式断言只有 CSV/PNG；因此 PR 的整体通过信息不能替代 DOCX 预览样本证据。
- [Issue #86](https://github.com/zhaoyongze123/workbench-oa-approval/issues/86) 明确要求真实 Word PoC、逐格式关键边界、真实多页图文 Word、损坏/权限失败/切换/多尺寸证据及独立 Review。[PR #85](https://github.com/zhaoyongze123/workbench-oa-approval/pull/85) 已提供业务详情契约与浏览器验收描述，但其当前状态是 OPEN；它是本地基线依赖，不是已合并的 main 基线。
- [.github/PULL_REQUEST_TEMPLATE.md](../../../.github/PULL_REQUEST_TEMPLATE.md) 有通用验证勾选、截图/命令/未验证范围栏目，并明确 CI 绿不等于业务验收；但栏目是空白自由文本，没有要求按能力列出样本、浏览器步骤、截图/视频路径和独立审阅结论。
- [.github/workflows/source-checks.yml](../../../.github/workflows/source-checks.yml) 运行 lint、typecheck、build、单测和 Playwright；没有 `build-storybook`，也没有把浏览器截图/视频作为 CI artifact 上传。CI 能证明命令通过，不能证明视觉产物已审阅。

## 给实现负责人的最小执行约束建议

在现有 Issue 与 PR 模板中加一张短的能力证据清单即可，不另建进度表：每项能力列出 **源码/契约位置、支持/不支持边界、代表样本、自动化断言、真实浏览器场景与截图/视频路径、审阅人/结论**。将实现、自动化覆盖、浏览器观察、真实样本审阅分开标记；缺少产物或审阅时保持“未验证”。轻量 CI 可补 Storybook build 和上传 Playwright 产物，负责留存可审材料，不对业务正确性或视觉质量自动判通过。文件预览 PoC 先用真实、授权可分享的多页图文 DOCX，对齐原文件与浏览器渲染的页面/段落/表格证据，再决定能力声明和技术路线。
