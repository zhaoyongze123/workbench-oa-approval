# Product Experience Contract (`workbench-oa-approval`)

## 1. Domain Glossary
| English Term | Canonical Chinese Label | Meaning |
|---|---|---|
| Template (`approval_templates`) | 审批模板 | Reusable approval definition with form schema and flow stages |
| Draft (`draft`) | 草稿 | Unpublished template edits isolated from active published version |
| Published Version | 已发布版本 | Immutable snapshot (`template_versions`) used by new instances |
| Instance (`approval_instances`) | 审批单 | A single submitted approval request |
| Stage / Task | 审批节点 / 待办任务 | An active or completed human approval step |
| Countersign (`all`) | 会签 | All assigned approvers in the stage must approve |
| Or-Sign (`any`) | 或签 | Any single approver in the stage can approve to advance |
| Transfer | 转交 | Reassign a pending task to another user |
| Withdraw | 撤回 | Requester cancels an in-progress approval |
| Notification | 站内信 | In-app notification for task assignment, decision, or completion |

## 2. Action Wording Dictionary
- Primary list/create CTA: `发起审批`
- Template actions: `新建模板` / `保存草稿` / `发布版本`
- Task decisions: `同意` / `驳回` / `转交` / `撤回`
- Filter scopes: `待我审批` / `我发起的` / `我已处理` / `全部`

## 3. Error Copy Contract
Every user-facing error MUST follow the 3-part pattern:
1. **What failed**: Clear action name (e.g., `发布模板失败` / `提交审批失败`)
2. **Understandable reason**: Human-readable cause without raw stack traces (e.g., `模板已被其他人更新（版本冲突）`)
3. **Next action**: Actionable recovery step (e.g., `请刷新模板后重试` or `请检查必填表单字段`)

## 4. Progressive Disclosure & Information Hygiene
- **No redundant subtitles under page titles**: Keep page headers crisp (`审批工作台`, `审批模板管理`, `发起审批`, `站内信`) without explanatory filler paragraphs underneath.
- **Hide raw technical DSLs by default**: Flow conditions MUST default to the structured business condition builder (field + operator + value). Raw FEEL expressions are accessible only via an explicit advanced mode toggle.
- **Truthful status representation**: Never display optimistic fake success before the API confirms persistence; disable duplicate submit buttons while mutations are pending and preserve `idempotencyKey` across retries.
