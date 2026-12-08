# 六大专项深度产品成熟度治理路线图（Six-Track PME）

> 基于已有 PME-1 → PME-4 成果，本轮从业务正确性、安全性、数据一致性、低代码设计深度、文件全生命周期与系统设置信息架构六个独立专项开展纵向打磨。

## 专项总览与推进顺序

| 顺序 | 专项 | 核心审计发现与目标 | 交付载体 |
| --- | --- | --- | --- |
| **Track 1（P0）** | **审批引擎与业务正确性** | 后端强制校验 `actionPermissions.transfer`/`comment`；修复 `decideTaskV2` / `returnTask` / 依次审批漏写 `dueAt`；修复办理阶段 `formDataPatch` 附件未绑定 `instanceId`；放行抄送人附件下载权限；Multer 上限放宽至 50MB 匹配系统设置；拦截对 `handling` 节点的批量同意。 | 后端领域与单测加固 PR |
| **Track 4（P0 重点）** | **附件与文件管理** | 建设全平台共享的上传（拖拽/进度/格式/大小限制）、文件列表、图片/PDF/文本/Office 预览弹窗（复用浏览器原生 + `@react-pdf` / `mammoth` / `xlsx` 轻量安全预览或服务端安全转换）、下载、草稿孤儿清理调度、管理员文件库与清理操作。 | 共享 `FileAttachmentField` / `FilePreviewDialog` + 后端预览与清理闭环 |
| **Track 5（P0 重点）** | **管理后台与系统设置** | 重构 `SettingsAdminPage` 信息架构（基础信息/审批规则/通知催办/文件与存储/数据备份与运行状态）；补充「恢复默认设置」、全页未保存离开拦截、实时系统健康/清理动作、清理无效字段（如未消费字段明确标注或删除）、与 Workbench 集成信息解耦。 | 设置页 IA 重构 + 后端恢复默认与清理接口 |
| **Track 2（P1）** | **表单及流程低代码设计器** | 表单设计器：明细子表汇总与默认值、条件规则引用完整性校验、布局与预览一致性；流程设计器：并行分支汇聚预览、自选审批人范围限制、节点配置完整性发布前校验。 | Form / Workflow Studio 深度增强 PR |
| **Track 3（P1）** | **员工审批工作台与业务协同体验** | 审批单列表快捷筛选/标签页记忆、评论 `@` 提及/审批轨迹过滤（仅看意见/全部动态）、加签/会签进度清晰展示、草稿箱管理。 | 工作台与详情抽屉协同增强 PR |
| **Track 6（P1）** | **全平台工程质量与 Workbench Agent 集成验收** | OpenAPI 契约与 Agent Actions 全量闭环验证、Storybook 全组件覆盖、全量 E2E + 真机浏览器验收与性能/查询预算复核。 | 全链路集成验收 PR |

## 验收原则

1. **优先修复正确性与安全性**（Track 1 先行合入）。
2. **禁止「只存库未消费」的配置**：每个设置项、节点属性、表单属性必须在运行时真实生效。
3. **公共能力沉淀为共享组件**：文件上传/预览/列表沉淀至 `frontend/src/components/composite/` 与 `rjsf-widgets/`。
4. **真机浏览器验收**：所有 UI 专项必须经 Playwright E2E + `read_file` 截图审阅 + CI 全绿后合入。

## 六大专项交付矩阵（PME Six-Track Completion Matrix）

| 专项 | Issue / PR | 核心交付成果 | 自动化验证 |
| :--- | :--- | :--- | :--- |
| **Track 1**: 审批引擎与业务正确性 | #72 / PR #73 | `actionPermissions` 后端强制校验、超时 `dueAt` 传递、办理附件关联、抄送附件权限、`batchApprove` 办理隔离 | `test/track1-engine-correctness.spec.ts` |
| **Track 2**: 表单及流程低代码设计器 | #78 / PR #79 | `workflow-validator` 流程配置校验、`OaNodeCard` 未配置告警角标、控件搜索、统一校验清单弹窗、`Cmd/Ctrl+S` | `e2e/track2-studio-maturity.spec.ts` |
| **Track 3**: 员工审批工作台与协同 | #80 / PR #81 | `/api/approvals/summary` 实时页签计数、SLA 超时/临期角标、快捷审批意见标签、评论站内信通知闭环 | `test/track3-workbench-collab.spec.ts` + `e2e/track3-workbench.spec.ts` |
| **Track 4**: 附件与文件管理 | #74 / PR #75 | `FilePreviewDialog`（图片/PDF/文本/CSV/Word/Excel）、`FileAttachmentList`、拖拽上传、内联预览接口、每小时孤立文件清理与管理台 | `test/track4-attachments.spec.ts` + `e2e/track4-attachments.spec.ts` |
| **Track 5**: 管理后台与系统设置 | #76 / PR #77 | 清理无效配置、`/api/settings/public` 动态应用名称、`inAppEnabled` 强制生效、恢复默认、未保存保护、备份列表下载与审计清理 | `test/track5-settings-maturity.spec.ts` + `e2e/track5-settings.spec.ts` |
| **Track 6**: 全平台质量与 Agent 验收 | #82 | Web + Agent Actions + 表单联动 + 附件 + 系统设置跨模块全链路集成验收与 `app:zip` 打包验证 | `test/track6-agent-e2e-acceptance.spec.ts` |
