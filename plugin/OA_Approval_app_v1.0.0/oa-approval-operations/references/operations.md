# OA Approval Actions Reference

| Action Key | Method | Path | Scope | Risk |
| --- | --- | --- | --- | --- |
| `oa.template.list` | `GET` | `/api/actions/approvals/templates` | `oa:read` | `read` |
| `oa.approval.list` | `GET` | `/api/actions/approvals` | `oa:read` | `read` |
| `oa.workbench.summary` | `GET` | `/api/actions/approvals/summary` | `oa:read` | `read` |
| `oa.approval.get` | `GET` | `/api/actions/approvals/{id}` | `oa:read` | `read` |
| `oa.approval.create` | `POST` | `/api/actions/approvals` | `oa:write` | `write` |
| `oa.approval.decide` | `POST` | `/api/actions/approvals/{id}/decide` | `oa:write` | `write` |
| `oa.approval.transfer` | `POST` | `/api/actions/approvals/{id}/transfer` | `oa:write` | `write` |
| `oa.approval.batch-approve` | `POST` | `/api/actions/approvals/batch-approve` | `oa:write` | `write` |
| `oa.approval.return` | `POST` | `/api/actions/approvals/{id}/return` | `oa:write` | `write` |
| `oa.approval.remind` | `POST` | `/api/actions/approvals/{id}/remind` | `oa:write` | `write` |
| `oa.approval.withdraw` | `POST` | `/api/actions/approvals/{id}/withdraw` | `oa:write` | `write` |
| `oa.approval.comment` | `POST` | `/api/actions/approvals/{id}/comments` | `oa:write` | `write` |

## 本人身份与偏好

`oa.context.get`（GET `/api/actions/personal/context`，`oa:read`）无输入参数，只返回当前委托成员的身份、OA组织摘要、本人通知/常用意见/默认工作台/收藏模板偏好及全局通知开关。不接受userId，不开放组织、角色或平台资料修改；查询返回系统身份也不代表获得管理员权限。部门/主管/用户组由OA管理员维护，平台姓名/邮箱由Workbench同步；本接口不虚构头像或平台资料维护URL。

需要解释当前身份、默认工作台或常用意见时先读取此Action；参数/身份/权限错误不得切换成员重试。资料使用同一Web个人中心服务，通知偏好仍受全局开关约束。401需回到平台登录，403需核查账号状态或Scope。真实平台发现/授权尚待联调。

## 有界查询

- `oa.approval.search`（POST `/api/actions/approvals/search`，oa:read）：scope、status、templateId、requesterId、createdFrom/createdTo（UTC ISO 8601，包含边界）、order、limit、offset；只返回授权元信息，不附表单、引擎状态或全量待办。排序为创建时间及ID，方向一致；默认20，最大100。业务字段数值筛选与金额排序尚不支持。
- `oa.task.search`（POST `/api/actions/approvals/tasks/search`，oa:read）：本人待办任务，支持instanceId、limit、offset。两者都返回total/nextOffset，详情按需使用旧get。旧list返回结构保留，其自由文本搜索收紧为仅匹配有权看到的字段；非发起人不能通过匹配数推断隐藏字段。

## 站内信与路径预测

- `oa.notification.search`（oa:read）：category、unreadOnly、limit、offset，仅本人可见消息，task包含评论，result包含撤回类型。返回 items、total、unreadCount、nextOffset；未读总数不随当前筛选变化。
- `oa.notification.mark-read`（oa:write）：all=true 或 ids（1～100个不重复真实ID）；两者不能同时提交，任一指定ID不可见时404且整批无写入。返回实际新标记数 updatedCount，重复为0；不会修改其他成员或隐藏消息。
- `oa.approval.preview`（oa:read）：templateId、formData、可选selectedApprovers；仅可发起模板，复用真实引擎，不产生实例。assumption=all_approved；status complete/truncated/not_simulated，hasUnresolvedApprovers 标识无法解析人员；不保证实际未来路径。进行中预测尚不开放。

## 附件元信息

- `oa.attachment.search`（oa:read）：instanceId 可选，默认本人上传且可见附件；指定审批单时按本人对象权限及历史字段权限过滤，limit默认20最大100，offset，返回total和nextOffset。管理员角色不会在Agent查询中自动获得全局附件访问。无文件内容、链接、storageKey。Workbench文件协议待真实平台核验。

## 按需详情与可靠评论

`oa.approval.read`：instanceId、section、limit、offset，summary/form/tasks/comments/audit/attachments/upcoming；total为当前分区授权记录数，nextOffset为下一页。表单单字段超过4096字节明确 omitted。`oa.approval.search` 的 filters 最多5项，sort最多1项数值字段，必须指定模板；dueBefore按本人待办期限。`oa.approval.comment` 支持稳定 idempotencyKey，同用户/实例/键重放同内容不新增评论通知，内容不同409；旧无键调用保留兼容。

`oa.preferences.update`（POST `/api/actions/personal/preferences/update`，`oa:write`）：以 `oa.context.get` 的 `preferencesDigest` 为 expectedDigest，patch 支持 notifications（局部合并）、commonComments（列表替换）、defaultWorkbench、favoriteTemplateIds（列表替换，最多100个，新增项必须具备发起权限）。不接受用户ID，冲突409后重新读取。Web PATCH 与 Agent 共用同一服务和摘要；旧 PUT 保留完整替换契约，但要求 If-Match，否则 428。
