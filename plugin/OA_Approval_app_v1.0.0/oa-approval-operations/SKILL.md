---
name: oa-approval-operations
description: Manage approval templates, submit approval requests, inspect todo tasks, and approve, batch-approve, return, remind, transfer, withdraw, or comment on OA approvals via Workbench actions.
---

# OA Approval Operations

Use the OA Approval actions returned by Workbench action discovery. All discovered actions require `user_delegated` identity (`oa:read` for queries, `oa:write` for mutations).

## Recommended Flow

1. **Before creating an approval**: Call `oa.template.list` to obtain the real `templateId` and `formSchema`, collect any missing required fields from the user, and pass a stable `idempotencyKey` on `oa.approval.create` so retries never create duplicate approvals.
2. **Checking the workbench**: Call `oa.workbench.summary` for the current member's tab counts and unread notification count. It returns counts only; use `oa.approval.list` with `scope=todo` to locate real `instanceId` and `taskId` values.
3. **Handling pending approvals**: Confirm destructive or final decisions (`approved` / `rejected` / `withdraw`) with the user when intent is ambiguous. Use `oa.approval.batch-approve` only for simple approval tasks; handling tasks must open the detail and are returned as per-item failures.
4. **Returning or reminding**: Read `oa.approval.get` first to obtain `instance.lockVersion` and `returnCandidates`. Pass both `expectedLockVersion` and the confirmed `expectedReopenedStageIds` to `oa.approval.return`; never guess a version or reopened scope. Use `oa.approval.remind` only as the requester, and respect the 5-minute cooldown reported by 400 responses.
5. **Reading details**: Use `oa.approval.get` to inspect form values, task history, comments, and audit logs. Never fabricate instance IDs or task IDs.

## Identity and retry boundaries

Use only discovered actions with the current delegated member. Application identity cannot act as an approver. On 401, return to Workbench authentication; on 403, explain the missing scope or business permission without switching users. Do not invent credentials, user IDs, or approval permissions.

Keep the create idempotency key and complete payload (including selectedApprovers) stable on retry. A 409 means the key or task state conflicts: inspect the existing result instead of changing the key automatically. Other writes, especially comments, have no general retry deduplication; after an unknown network result read the detail before deciding whether to repeat the action. Do not claim approval success until a real successful response is observed.

For current identity and personal business preferences, use `oa.context.get`; it accepts no user ID and grants no organization or role management rights. To update notifications, common comments or the default workbench, call `oa.preferences.update` with the returned `preferencesDigest` as `expectedDigest` and only the requested fields in `patch`. Notification fields merge individually; common comments replace the list. On 409 or unknown response, read current preferences and verify intent before retrying; never substitute another user's identity. Favorite-template changes are not supported by this Action. See [operation reference](references/operations.md) for boundaries.
