# Product Maturity Engineering（产品成熟度工程）

> **核心原则**：**功能存在 ≠ 功能完整，功能完整 ≠ 体验成熟，测试通过 ≠ 产品验收通过。**

## 1. 五大治理体系协同

| 治理体系 | 解决的核心问题 | 落地载体 |
| --- | --- | --- |
| **软件架构治理** | 分层边界、模块解耦、数据模型是否合理 | `dependency-cruiser`、领域模块边界 |
| **软件工程治理** | 代码可靠性、类型安全、无死代码、测试与 CI | ESLint、TypeScript、`knip`、Vitest、Semgrep |
| **六层设计体系（L1–L6）** | 视觉 Token、组件复用、页面模式与交互契约是否统一 | `docs/design-system/`、`lint:design`、Storybook |
| **前端工程规范** | 布局防挤压、容器响应式、复杂拖拽/动效/性能/A11y 是否稳定 | `component-contracts.md`、`interaction-design.md` |
| **产品成熟度治理** | 业务功能是否完整、规则是否严谨、配置是否真实生效、操作是否顺手、跨模块是否闭环 | 本文档矩阵 + 真实浏览器场景逐项验收 |

Agent 入口的业务覆盖、结构化设计、Web/Agent 双向兼容及真实自然语言任务验收，按 [OA Agent 全业务能力建设标准](../workbench/agent-capability-standard.md) 细化。模型自述成功、接口测试和 CI 通过均不能代替实际业务终态及平台联调证据。

## 2. 七维产品成熟度验收标准

每个业务模块 PR 必须同时通过以下 7 个维度审查：
1. **功能完整性**：对照钉钉审批、飞书审批、简道云、宜搭，具备成熟产品应有的完整闭环，而非仅基础 CRUD。
2. **业务规则**：正常、异常、边界、权限上限、状态流转与前后端数据一致性全覆盖。
3. **业务细节**：配置项、操作选项、默认值与空态行为贴合真实业务场景。
4. **交互体验**：操作自然流畅，优先复用 `FormDialog`、`FormDrawer`、`MemberGroupPicker`、`ConditionRuleBuilder`、`DataTablePagination`。
5. **业务闭环**：配置项在下游运行时真实生效（禁止「只存库未消费」）。
6. **工程实现**：复用成熟开源框架与官方最佳实践，不重复造轮子。
7. **产品验收**：必须通过真实浏览器完整操作、截图与交互视频审阅，禁止仅凭 CI 绿灯或单测通过宣称验收通过。

## 3. 模块级产品成熟度矩阵与纵向打磨路线（PME-1 → PME-4）

| 批次 | 优先级 | 覆盖模块 | 核心完善内容 |
| --- | --- | --- | --- |
| **PME-1** | **P0** | 发起审批 (`NewApprovalPage`) + 审批工作台与详情 (`WorkbenchPage` / `InstanceDetailSheet`) | 动态审批路径实时预测、发起草稿暂存、驳回/撤回一键「重新发起」；「抄送我的」视图、模板筛选、批量同意；审批节点 RJSF 局部编辑、`MemberGroupPicker` 转交、完整后续节点预览与人工催办 |
| **PME-2** | **P0** | Workflow Studio (`WorkflowStudio` / `NodeConfigDrawer`) | 清理旧硬编码角色策略、选人切换 `MemberGroupPicker`、条件分支复用 L3 `ConditionRuleBuilder`、空审批人兜底策略与退回指定节点 |
| **PME-3** | **P1** | 模板管理、表单设计细节与系统设置闭环 (`TemplatesListPage` / `TemplateStudioPage` / `SettingsAdminPage`) | 模板启用/停用上下架、克隆复制、历史版本快照与恢复草稿；删除被引用字段影响提示、日期默认当天；`SettingsAdminPage` 全配置项后端真实生效闭环审计 |
| **PME-4** | **P2** | 站内信 (`NotificationsPage`) + 统计分析 (`AnalyticsPage`) | 站内信类型筛选、分页与侧栏角标即时同步；统计分析自定义时间区间、审批人效率排行与受控导出 |

复杂 UI 的能力定义、代表样本和逐项证据要求见 [`domain-patterns/README.md`](domain-patterns/README.md)。该文档是 PME 与现有 L3–L6 设计契约的纵向落地说明，不另设治理层级，也不重复维护进度状态。PME 表中的目标或既有测试不能单独证明真实样本已验收；缺少样本和浏览器证据的能力必须保留为未验证。
