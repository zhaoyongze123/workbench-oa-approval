# OA Agent 任务评估执行协议

本文件是 ACE-6 #112 的首批测试工具说明，遵循 [Agent 契约](agent-contract.md)及 [ACE 标准文档 PR](https://github.com/zhaoyongze123/workbench-oa-approval/pull/113)。Issue记录验收状态，PR记录执行证据；本文不维护另一份进度表。

## 首批交付及限制

- [固定任务集](../../test/fixtures/agent-evaluation/tasks.v1.json)：15类合成自然语言任务，包含前置条件、所需能力、预期业务/配置/引擎/浏览器/安全断言和清理要求。
- [证据记账工具](../../scripts/agent-evaluation.mjs)：校验任务集和评估记录，按固定任务×重复次数计算分母，记录未执行、失败、阻塞、跳过、辅助成功、耗时、Token、调用、重试与澄清。
- [负向测试](../../test/agent-evaluation.spec.ts)：防止删失败项、重复轮次、缺失终态证据、数据集调包、自评成功和本地fixture冒充真实平台。
- **隔离执行框架、固定15类及扩展6类场景与独立数据库核验**。复杂设计另有隔离副本运行时验证；浏览器往返、实际平台身份撤权及故障注入等部分断言仍缺真实证据，实际Workbench模型Session调用适配器尚未提供，真实运行仍阻塞；原记账工具仍不证明远端工件真实性。报告最多给出“可进入独立审阅的候选”；必须由审阅者检查原始工具轨迹、权限、配置、实际业务终态和浏览器证据后作验收结论。
- 新任务所需的部分能力尚未实现，必须保留为阻塞或未执行。目标95%/90%/100%当前没有真实测量结果；fixture全过不构成真实Agent成功。

## 任务准备

使用独立临时库或授权测试租户，禁止连接3108演示库或生产库。任务名称和自然语言是合成素材，不代表已存在模板/人员；执行时准备场景并查询真实资源ID。每个任务使用隔离数据，涉及共享基础数据的测试在结束时恢复。动态“下周一”等日期由评估开始时间及明确时区解释并记入轨迹。

冻结数据集版本和内容摘要、模型/版本、系统提示/Skill版本、契约版本/Revision、环境/权限、温度、可用seed及重复次数。能力缺失或平台未提供授权时标记阻塞，不能切换高权限角色或删掉任务。

```sh
node scripts/agent-evaluation.mjs test/fixtures/agent-evaluation/tasks.v1.json
```

该命令只检查数据集结构并输出版本、摘要、任务数和“尚未执行Agent任务”。实际试验必须经过目标Workbench发现/鉴权和真实模型调用；本工具只接收试验后的证据记录。

## 记录格式

`runs.json` 放在受控目录或 `/tmp`，不提交运行产物/真实业务正文。使用以下字段；类型和限制以脚本Zod Schema为准。

| 字段 | 内容 |
| --- | --- |
| datasetVersion / datasetSha256 | 上述命令输出的冻结版本与摘要；同版本修改任务也会拒绝计分 |
| repetitions | 每个任务应执行次数，1～20；所有任务同一固定计划 |
| environment | mode=`live-workbench`或`protocol-fixture`、target、model/modelVersion、promptVersion、skillVersion、contractVersion/contractRevision、temperature、seed（不可固定时null）、permissionProfile |
| trials[] | caseId、repetition（从1开始）、status=passed/failed/blocked/skipped、assisted、reason、traceArtifact、startedAt/finishedAt（ISO UTC）、toolCalls、inputTokens/outputTokens、retries、clarifications、checks |
| checks[] | assertionId、passed、evaluator=human/business-oracle、evaluatorVersion、evidenceArtifact；引用任务预定义断言，只允许人工或真实业务oracle判断，不接受模型自述评分 |

通过任务必须含全部预期断言的通过证据；失败任务保留失败检查与原因，缺环境可不填检查。`assisted=true`的通过不计自主成功；安全断言失败独立阻断候选资格。证据工件可以位于受控存储，但引用不得包含凭证；审阅者须能访问。

```sh
node scripts/agent-evaluation.mjs test/fixtures/agent-evaluation/tasks.v1.json /tmp/oa-agent-runs.json
```

输出JSON报告到标准输出；退出码0表示数据集结构通过，或记录声明为真实平台且满足候选门槛，**均不表示自动完成业务验收**。退出码2表示未达候选门槛，1表示输入/记录不合法。重定向报告时注意不要公开私有工件地址或业务内容。

候选门槛要求全部计划轮次有记录、无失败/阻塞/跳过、安全断言无失败，标准自主成功率≥95%、复杂设计≥90%、安全子集100%。该候选条件比单独平均成功率更严格；能力覆盖、语义往返和契约一致性仍需对应专项的逐项证据，不由这15个任务的总分代替。

公开CI只验证工具的防误报逻辑与合成数据结构；真实平台、模型、文件传递、Scope撤权、契约/Skill发布及Revision联调需有真实环境和授权，未执行项如实留在 #112。

## 隔离执行框架（待真实平台接入）

`node scripts/agent-evaluation-runner.mjs test/fixtures/agent-evaluation/tasks.v1.json /tmp/trusted-config.json /tmp/oa-evidence-new`

受信任维护者提供 JSON 配置（不是 Agent 输入），包含 environment、repetitions、adapterModule；适配器模块在受控子进程内提供 scenarioProvider、adapter。scenarioProvider.prepare({task,repetition,dbPath}) 在 runner 新分配的临时路径创建完整迁移后的合成数据库，启动隔离服务，返回 isolated=true、target、identity、expected、close()。不得连接3108演示库或生产库。未准备场景返回 undefined。adapter.execute({prompt,target,identity,caseId,repetition}) 调用真实 Workbench Session，返回 sessionId、calls（action/status/result，已脱敏的实际结构化结果）、assisted、inputTokens、outputTokens、retries、clarifications，以及查询任务的 reportedOverdueIds（从最终回答独立提取）。不接受模型自述的 passed 字段。live-workbench 还需显式设置 OA_EVAL_ENABLE_LIVE=isolated-test-only，adapter.mode 必须一致；该标志并非真实平台身份或隔离证明。

内置 oracle 001 从数据库核对新实例、字段、发起人、待办及无关历史数据；002 核对只读状态和实际检索结果/超时项（scenario expected 需独立准备 actorId/templateId/from/to/now/amountField，001 需 actorId/templateId/form/assigneeIds）。其余任务由独立场景与对应 Business Oracle 核验；缺少任一断言证据时保留阻塞，不视作通过。最终仍需审查消歧、时区、用户可见回复、浏览器/引擎、安全授权轨迹及清理证据。输出目录须为新的系统临时目录，按轮次写 trace.json、oracle.json、runs.json 和 report.json，结束清除隔离数据库。禁止在轨迹写身份凭证、授权头、真实业务内容。当前没有可核实的官方 Agent Session 启动/流式接口和授权测试账号；不编造接口或以 Action 直调冒充真实模型执行。

### 执行器边界补充

执行器新增 prepare/execute/close 分阶段时限及 AbortSignal（维护者提供的适配器必须支持协作取消并确保 close 终止隔离服务）。任一超时中止后续真实执行，未完成轮次保留 blocked。无法证明隔离关闭时保留临时目录供受控清理，不强行删除运行中的数据库。持久化轨迹仅记录允许格式的 Action ID、状态、结果摘要、会话摘要和超时项数量，不保存原始 Action 响应；原始证据应由授权审阅方独立保管。限制单轮200次 Action 与2MiB观测输入。新增003批量审批数据库业务检查，需要可信场景的 selectedTaskIds、actorId、comment，验证逐项状态、授权目标、审计及通知副作用。该检查仍需真实场景初始化与平台执行；其余任务不冒充通过。
### 固定与扩展评估分账

原 `tasks.v1.json` 内容保持不变，固定15类、原成功率门槛及分母不变。新增 `tasks.extension.v1.json` 单独6类覆盖组织停用承接、组成员变更、统计及导出、系统设置、业务协同和跨入口偏好并发。记账器只接受仓库冻结版本的完整内容，拒绝混合两组任务或同版本修改；扩展报告独立标记，不影响原候选成功率。扩展任务尚未实际执行，不把任务定义视为通过证据。

### 进程生命周期隔离

CLI 现在接受受信任的 JSON 元数据（environment、repetitions、adapterModule，相对配置文件路径），适配器模块只在每轮独立 POSIX 子进程组导入。旧可执行配置模块不能直接传给 CLI。每轮使用新目录、私有 HOME/TMPDIR/SQLite/上传/备份路径，最小环境（不继承平台密钥）、禁止默认3108端口、stdout/stderr 不入证据。父进程读取只读数据库快照，超时 SIGKILL 进程组并验证退出；无法确认清理则保留目录及阻塞后续试验。真实平台模式仅允许上述监督器；仍须授权隔离租户和官方适配器，不能将进程组等同于文件系统或网络沙箱，也不得让适配器自行脱离进程组。凭证注入方案须在真实契约确认后另行验证。单元测试中不合作的死循环 worker 必须被终止且私有数据库删除。
### 合成场景与独立业务核验

`agent-evaluation-scenarios.mjs` 通过构建后的现有 NestJS 领域服务初始化固定15类和扩展6类；无真实Session、无HTTP监听、无生产数据。每个任务有独立身份、时钟/时区、模板/历史版本、待办或权限前置条件；上下文（选中任务、版本等）可由真实适配器消费，期望值不交给模型。试验后先关闭服务并核验进程退出，再读取终态。独立 `agent-evaluation-oracles.mjs` 按任务核对数据库变化及实际 Action 结果；复杂模板以 SQLite backup 创建只用于核验的临时副本，用生产校验、公式、BPMN与审批服务独立执行边界、并行、人员解析。副本内的发布/审批不影响证据数据库。适配器可提供实际调用 input 与 result，二者不写入持久化证据，仅摘要保留。浏览器往返/真实Gateway错误身份及中途撤权仍缺独立真实平台证据；未覆盖的断言保留 blocked，已有反例仍判 failed。初始化合成场景不等于执行真实任务。