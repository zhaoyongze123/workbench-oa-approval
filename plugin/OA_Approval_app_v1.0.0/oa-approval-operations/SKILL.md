---
name: oa-approval-operations
description: Manage approval templates, submit approval requests, inspect todo tasks, and approve, reject, transfer, withdraw, or comment on OA approvals via Workbench actions.
---

# OA Approval Operations

Use the OA Approval actions returned by Workbench action discovery. All 8 actions require `user_delegated` identity (`oa:read` for queries, `oa:write` for mutations).

## Recommended Flow

1. **Before creating an approval**: Call `oa.template.list` to obtain the real `templateId` and `formSchema`, collect any missing required fields from the user, and pass a stable `idempotencyKey` on `oa.approval.create` so retries never create duplicate approvals.
2. **Handling pending approvals**: Call `oa.approval.list` with `scope=todo` to locate the real `instanceId` and `taskId` assigned to the current user. Confirm destructive or final decisions (`approved` / `rejected` / `withdraw`) with the user when intent is ambiguous.
3. **Reading details**: Use `oa.approval.get` to inspect form values, task history, comments, and audit logs. Never fabricate instance IDs or task IDs.
