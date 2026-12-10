# ACE / UX 统一候选验收入口

唯一候选：[Draft PR #136](https://github.com/zhaoyongze123/workbench-oa-approval/pull/136)。不独立合并之前的 PR，不连接3108，不发布、不部署。

## 锁定与本地自动化

仅在 #136 最终同一 SHA 的 backend-checks、frontend-and-e2e、security-and-guardrails、domain-evidence-gate 全部通过且独立 Review 完成后锁定候选。不可使用旧 SHA 的 CI 证明新提交通过。PR 记录最终 SHA；本文不维护第二份易过期的 SHA 表。

本地从单独 worktree 取候选（不要在主工作目录、3108 或现有业务数据目录运行）。Node 22；Linux/macOS，系统应有浏览器所需依赖和 Noto Sans CJK SC 字体。以确认锁定的完整 SHA 替换下方变量：

```sh
git fetch origin feat/ace-integrated-acceptance
git worktree add --detach ../oa-ace-acceptance <FINAL_FULL_SHA>
cd ../oa-ace-acceptance
npm run ace:acceptance -- --sha <FINAL_FULL_SHA>
```

可加 `--headed` 观察真实浏览器合成回归。脚本验证 worktree、SHA、干净工作区和非3108端口，隔离临时目录和平台配置环境变量，复用现有安装、lint/架构/死代码、类型、构建、后端测试、契约/ZIP、前端/Storybook 和全量 UX/E2E。测试完成后清除私有临时运行目录；报告、合同与 ZIP 保存在打印的独立 evidence 目录，Playwright 工件仍在该 worktree 的 test-results / playwright-report。报告 localGates 仅表示本地自动门禁；安全/领域证据门禁以同 SHA 的远端 CI 为准，真实 Workbench 仍标 not_run。不得将该命令退出0视为产品验收。

## 证据矩阵

| 范围 | 自动化证据入口 | 必须保留的边界 |
|---|---|---|
| Action 注册、身份、Scope、角色及对象/历史字段 | workbench-integration、b2-authz-attachments-reminders、workbench-package-gate | 本地签名夹具不是平台真实授权；真实撤权需 Session 验证 |
| 写操作：发起、决定、转交、退回、撤回、评论、催办、批量 | approval-service / track6 / runtime-snapshot / pme1 回归及 oa.approval.recover | 真实网关响应丢失、凭证中途撤销与操作日志独立核对 |
| 模板设计、恢复、发布、启停范围、复制 | ace3-design-engine、ace3-runtime-snapshot、template-draft-cas；确认摘要审计 | 模板保存/复制按版本或稳定 code 核对，禁止盲重试 |
| 组织、角色、状态、偏好、系统配置 | user-admin-casl、user-preferences、b4-settings-audit；事务CAS及审计回执 | 实际目录与真实 Scope 同步未测 |
| 查询、附件、统计、预算与迁移 | query-budget、action-response-budget、b2、b3、ace-historical-migration | 合成规模不是生产性能；附件协议不提供虚构链接 |
| 固定15类及扩展6类 | agent-evaluation-runner、agent-evaluation、各场景/Oracle、独立运行时副本 | 数据集分账；真实模型未执行，不输出模型成功率 |
| Studio 与 UX | 全量 Playwright、Storybook，参见 [视觉及交互矩阵](../design-system/acceptance-matrix.md) | 实际模型产物往返、人工视觉、触摸/读屏及真实数据需核对 |

## 真实平台阻塞与最终审阅

按 [Agent 评估协议](agent-evaluation.md) 对接官方 Session 创建、会话消息与流式/Action 轨迹、真实测试身份及 Scope、独立租户与可核对清理。文件上传/下载/交付须以平台实际契约为依据，不能以本地文件或生成的 URL 冒充。固定集分母15×重复次数，扩展集6×重复次数单独报告；未执行、部分证据、阻塞均不计自主成功。

独立审阅者应使用锁定 SHA 核对全 diff、SQL 写事务/回执、数据权限、真实业务终态、场景初始化、正负 oracle 及清理工件。实现者自查不是独立签字。POSIX 进程组提供执行生命周期边界，不等同操作系统文件/网络沙箱；真实平台须有经授权隔离租户与受控运行环境。未证实清理则禁止继续试验。

未获得上述真实环境、官方契约及独立审阅时，保持 Draft，Issue 不关闭，不发布、不合并、不部署。
