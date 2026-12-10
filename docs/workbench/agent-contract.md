# OA Agent 契约、发布与联调

本专项仅消费官方 SDK 的 `Actor`、`ExposeApi`、`publishContract`、`publishSkill`；没有自建 OAuth Server、Token 签发或网关鉴权。官方依据固定为 SDK main `62cbf914011a47603ffffb77f87ea30605fb5ec3`，Node SDK beta.9 的 `INTEGRATION.md`、`CONTRACT.md` 与 `examples/fieldnotes/scripts/note-contract.mjs`。

全业务扩展遵循 [OA Agent 全业务能力建设标准](agent-capability-standard.md)。该标准区分现有接口与拟建设能力，不改变本文当前可调用清单或真实平台待联调结论。

## 现有 Action 审计

全部业务 Action 只接受 `user_delegated`，用户与 Web 以同一 Workbench ID 映射至本地用户、共用业务服务与对象 ACL。应用身份只能用于 `users.sync` 等明确允许的基础集成能力，不能办理成员审批。

| Action | Scope | 参数与权限 | 重复与异常处理 |
| --- | --- | --- | --- |
| oa.approval.search / oa.task.search | oa:read | 本人范围内审批元信息及本人待办分页，UTC创建时间筛选（审批摘要），稳定排序，不附全部表单或待办 | 可重试；默认20最大100；指定模板时支持授权标量过滤及数值排序 |
| oa.notification.search / oa.notification.mark-read | oa:read / oa:write | 本人可见站内信分页、指定或全部已读；混合越权整批拒绝 | 已读操作幂等；返回新增已读数 |
| oa.approval.preview | oa:read | 本人可发起模板无副作用预测；假定全部同意，显式状态及未解析人员标志 | 不产生审批；不代表实际未来路径 |
| oa.analytics.query | oa:analytics:read | CASL管理员 + 委托身份；UTC创建时间队列，最长366天；完整概览、时间或模板有界分组、可选数值字段统计 | 历史隐藏字段拒绝；分组截断及耗时样本数显式返回；支持人员/节点维度及有界聚合导出 |
| oa.settings.get / oa.settings.update | oa:settings:read / oa:settings:write | 委托管理员；白名单读取，plan/confirm，摘要绑定执行者、原状态及变更 | 过期或篡改摘要409；data/security仅Agent只读 |
| oa.audit.search | oa:audit:read | 委托管理员，精确过滤分页审计元信息，不含 before/after 快照 | 只读；稳定排序 |
| oa.system.status | oa:system:read | 委托管理员，脱敏本地状态，不测试平台连通性 | 已配置Scope不等于用户已授权Scope |
| oa.attachment.search | oa:read | 本人上传或本人可见审批单附件元信息分页；历史隐藏字段保守拒绝，SQL计数前授权 | 只读；不返回文件内容、路径或链接 |
| oa.admin.user.search / oa.admin.user.get | oa:org:admin:read | 委托管理员，账号摘要及业务计数，不返回审计快照 | 有界查询 |
| oa.admin.user.role / oa.admin.user.status | oa:org:admin:role / oa:org:admin:status | 独立Scope，计划确认，绑定原状态、待办和承接人；禁止直接取消运行中待办 | 摘要冲突409，需重新确认；不允许自降权或停用最后管理员 |
| oa.admin.organization.change | oa:org:admin:write | 委托管理员；部门/组创建更新删除、用户归属，计划确认；引用保护 | 不包含角色/状态；摘要冲突需重新确认 |
| oa.approval.read | oa:read | 按分区有界查询，历史字段保守过滤，审计元信息，受限预测不开放 | 只读，明确省略大字段及预测状态 |
| oa.preferences.update | oa:write | 本人通知、常用意见、默认工作台、收藏模板局部更新；绑定 context 返回的 preferencesDigest，新增收藏必须有发起权限 | 过期摘要409，无写入；未知结果重新读取；不接受用户ID |
| oa.analytics.capabilities / oa.analytics.export | oa:analytics:read | 委托管理员；口径、字段、人员/节点维度，聚合JSON/CSV报告 | 64KiB及分组预算，超限拒绝；无平台文件链接 |
| oa.context.get | oa:read | 无参数，仅本人平台身份、OA组织摘要及业务偏好，附加本人偏好摘要 preferencesDigest；不含模拟头像/资料URL，不授予管理权限 | 查询可重试，no-store/private；未知参数400 |
| oa.workbench.summary | oa:read | 无参数，仅本人todo/done/initiated/cc与可见未读计数，与Web共用摘要服务 | 查询可重试；未知参数400；无权/停用拒绝 |
| oa.template.list | oa:read | 仅当前成员可发起的已发布模板 | 查询可重试 |
| oa.approval.list | oa:read | all/initiated/todo/done/cc、status/search/limit/offset；服务端过滤可见性 | 查询可重试 |
| oa.approval.get | oa:read | 真实实例 ID、实例 ACL、隐藏字段屏蔽 | 404/403 不当作空单据 |
| oa.approval.create | oa:write | templateId/formData/selectedApprovers；模板发起规则与服务端表单校验 | 同成员同幂等键同载荷复用，载荷含自选审批人；不同载荷409；头/正文键冲突400 |
| oa.approval.decide | oa:write | taskId/decision/comment/formDataPatch；当前待办人、字段及节点权限 | 已处理任务拒绝；不盲目重复写入 |
| oa.approval.transfer | oa:write | taskId/targetUserId/comment；当前待办与节点转交权限 | 先重新读详情确认结果，不自动重试 |
| oa.approval.batch-approve | oa:write | items[{instanceId,taskId}]/comment；仅简单审批任务，办理节点逐项返回失败 | 返回逐项结果，部分失败不自动重试 |
| oa.approval.return | oa:write | taskId/comment/expectedLockVersion/expectedReopenedStageIds；真实经过路径与重开范围确认 | 版本或范围不一致409；缺少活动快照拒绝 |
| oa.approval.remind | oa:write | id；仅发起人，5分钟内重复催办400 | 冷却期内不重复调用 |
| oa.approval.withdraw | oa:write | id；发起人及可撤回状态/设置 | 已结束或不允许撤回拒绝 |
| oa.approval.comment | oa:write | id/content；实例可见性与节点评论权限 | 无通用写入幂等键，未知结果须先读详情核对，不自动重试 |

| oa.directory.search | oa:org:read | 最多20组真实人员/部门/用户组查询，总候选200；最小资料与活跃人员 | 只读，单字中文可搜索；不接受执行者ID |
| oa.template.search / oa.template.get | oa:template:read | 成员仅可发起摘要与当前表单；管理员按draft/published/version分区读取 | 损坏范围拒绝开放；旧历史标明缺快照 |
| oa.template.capabilities | oa:template:design | 实际15控件、规则/流程枚举与按需模型，管理员 | 仅支持新V2设计，不推断平台能力 |
| oa.template.save-draft / oa.template.patch | oa:template:design | 完整草稿/原子RFC6902；更新强制ID+锁版本，未知流程字段拒绝 | CAS409；失败整批不写，未知结果按code/版本摘要核对 |
| oa.template.validate / oa.template.simulate / oa.template.diff | oa:template:design | 权威校验/真实引擎无写入模拟/精确差异；最多20样例、100步、整批10秒 | 截断/失败不算完成；返回结构化路径与预算 |
| oa.template.publish | oa:template:publish | 管理员、读取版本、定义摘要及本次确认摘要必填；Web与Agent统一校验 | CAS生成不可变完整设计快照；旧确认409 |
| oa.template.versions / oa.template.restore / oa.template.duplicate | read / design / design | 版本摘要有界；恢复经diff确认，legacy仅显式form-only；复制固定code | 恢复生成新草稿，不修改在途实例或生效范围；重复code409 |
| oa.template.configure | oa:template:publish | 启停/发起范围先计划再确认，CAS与审计；不接受草稿patch暗改 | 立即影响新发起，旧确认或版本不符409 |

`src/workbench/action-schemas.ts` 是运行时参数事实源；OpenAPI 通过成熟的 Zod → JSON Schema 转换生成相同参数约束。`WorkbenchRegistry` 从实际路由装饰器提供路径、方法、Scope 和身份元数据。响应声明核心对象及集合，不将未知扩展字段当成完整静态模型。`validateContractManifest()` 校验业务 Action 数量、ID/路径/方法/Scope/参数及 Skill 引用。`users.sync` 是平台基础回调，不放进用户操作 Skill 的业务 Action。

## 预览与发布

```sh
npm run build
node scripts/export-contract.mjs --output /tmp/oa-contract.json --version oa.approval.v2
# 显式发布需要真实环境配置和授权；以下仅为操作说明，本专项没有对真实平台执行。
node scripts/export-contract.mjs --publish --version oa.approval.v2 --state ./data/workbench-contract-release.json
# 回退内容须在历史文档中显式更新 info.version，并以新的 --version 发布；不能隐式重放旧版本。
node scripts/export-contract.mjs --publish --skill --skill-key oa-template-design --version 1.1.0 --state ./data/workbench-template-skill-release.json
```

预览只初始化内存业务容器，不联系 Workbench，也不打开演示库。发布使用统一校验后的服务端配置，凭证绝不进入契约、Skill、前端或发布记录。Skill 发布额外依赖目标 Workbench 部署支持该接口及授予本应用 `skills.publish`；合同发布也必须确认部署的 contracts 能力。命令行具备能力不代表目标部署已支持。

发布记录绑定目标 URL、Application ID、Audience、Client ID 与发布类型。首次 Revision 为 null；后续使用上次已确认的 Revision。写前落盘 pending，网络失败/响应丢失后保留同一版本、原文档、原 Revision，禁止换内容覆盖未知结果。重试沿用完全相同的参数；成功后记录新 Revision 与历史，同版本不同内容拒绝。CLI 默认拒绝重新发布已离开 current 的历史版本，防止幂等历史回执被误作新的当前 Revision。回退内容可采用新发布版本；官方支持的原版本回滚需在目标部署核实真实 Revision 语义后由授权负责人执行，本工具不假称自动回滚已验证。

本机文件锁用于同一发布记录的进程互斥。**发布工作站或单实例发布任务必须共用同一个持久化状态文件；多节点不能各用一份文件并发发布。** 如进程崩溃留下锁，只能在确认没有运行中的发布进程后人工删除 `.lock`；不要删除 pending 或重置 Revision 来绕过冲突。平台409冲突应核对当前版本和 Revision，再由授权负责人处理，工具不猜测或自动覆盖。

## 验收分类

- 本地：SDK 验签协议测试覆盖过期、Issuer/Audience 错误、Scope 未授权、身份模式不允许、Action/HTTP 方法错配、浏览器声明用户不一致；Web/Agent 同身份幂等与跨用户对象权限；发布记录未知结果/重试/冲突/互斥。测试内生成的密钥及 HTTP fixture **仅为协议测试**。
- 真实平台待联调：托管 SSO 的真实 Cookie/网关注入、OAuth 授权与实际 Scope 撤权、目标部署发现/JWKS、真实 Agent 调用、contracts/skills 发布/Revision 冲突/回滚、平台退出及宿主主题。
- 未建设：没有 OA 实际出站业务需求，不接入 Studio、Chat，不申请无用的出站 Scope。没有提供真实平台环境或凭证时，不运行真实发布，不宣称集成成功。

旧版本带自选审批人的幂等记录未包含该选人载荷哈希；新版本对此采用更完整的载荷哈希。这类旧请求重试可能返回409，需核对原单据后使用新的幂等键，不能直接重复提交。

ACE-4集成候选已开放本人上下文与偏好局部写入、组织管理、分析与受控设置；真实Workbench发现和授权待联调。
ACE-2后续已开放有界目录与模板发现；退回、催办、批量、附件等按Issue逐项验收。模板完整设计链与SDK/多Skill应用包仅完成本地验证，不能据此将六专项或真实Workbench联调判定完成。

### 统计口径补充

`oa.analytics.query` 基于审批发起时间筛选，状态及SLA是查询时点状态，不是历史时点快照；耗时指标基于有效时间戳的已同意/驳回实例，小时、nearest-rank百分位。Web统计共享同一概览及分组实现。Web CSV/JSON导出超过2000条明确拒绝并提示缩小范围，不再静默截断。历史隐藏字段采用跨版本保守拒绝；金额单位由业务字段定义，服务端不猜测。

### Web 与 Agent 个人偏好并发

Web GET `/api/me/preferences` 与 `oa.context.get` 返回同一本人摘要。Web PATCH 与 Agent `oa.preferences.update` 复用同一事务、白名单、收藏发起权限及 CAS；兼容 PUT 必须携带强 If-Match（带双引号摘要），缺失返回 428，陈旧返回 409。旧客户端必须先读取再提交，不允许盲写。

### 历史字段读取策略

非发起人（包括管理员及抄送成员）按实例发布版本的历史隐藏字段并集保守过滤；损坏或未知权限版本拒绝表单、附件、筛选、聚合与预测。旧详情、列表、分区、附件、统计使用同一策略；转交回执以原执行者身份读取。历史催办不返回可能隐藏的标题，非发起人旧详情审计仅返回元信息。已关联附件不得由管理员直接删除。

### 账号停用与组织一致性

停用计划包含当前活跃直属下属、部门负责人、用户组和固定人员模板版本引用数量；摘要绑定实际依赖。停用前先迁移直属主管/部门负责人及被引用组的最后活跃成员；固定历史模板不自动改写，必须按计划提示影响并由管理员调整正式版本。待办承接保留 activationId、时限、顺序，在同一事务更新实例 CAS、旧/新任务、通知及审批/权限审计。按通知全局开关及承接人偏好投递；运行中待办禁止直接取消。

### 审批写操作恢复

`oa.approval.recover` 仅查询本人业务键和当前状态；不返回原始表单、评论、审计载荷。任务处置采用原任务 ID 为单次业务键，在同一事务写入确定性审计 ID 与请求哈希；相同载荷重放返回当前授权视图，不同载荷冲突。并发 CAS 失败后可查终态。旧历史记录和被清理的审计凭据可能无法证明具体操作，found=false 不是未执行证明。催办幂等键可选（旧客户端兼容），事务内重查冷却与待办；结果只计实际投递。批量同意逐任务恢复。撤回以实例终态为依据。

分区读取七种 section 使用独立结构化 items 契约，最多100条且约32KiB（预留元信息空间），byteTruncated 表示字节预算截断，nextOffset 按实际返回条目推进。旧 list 的 todoTasks 改为与请求相同的独立待办分页，不再全量读取；两集合 total 仍以原实例集合为准，需准确待办数量时调用 `oa.task.search`。旧完整详情仅用于兼容，优先分区读取。
