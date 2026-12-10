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

`oa.preferences.update`（POST `/api/actions/personal/preferences/update`，`oa:write`）：从 `oa.context.get` 获取 `preferencesDigest`，作为 `expectedDigest` 提交。例如 `{"expectedDigest":"读取所得摘要","patch":{"notifications":{"reminder":false}}}`。通知逐项合并；常用意见数组整体替换；默认工作台仅支持 todo/all/initiated。拒绝未知字段、空 patch、其他用户 ID；收藏模板保持不变，尚不支持修改。摘要冲突409无写入，未知结果先重新读取本人状态，不盲目重试。旧 Web PUT 仍保持原整份替换兼容语义。
