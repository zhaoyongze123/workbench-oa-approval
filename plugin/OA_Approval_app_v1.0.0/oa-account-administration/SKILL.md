---
name: oa-account-administration
description: Inspect OA accounts and confirm explicit administrative role or status changes using separate scopes.
---

# Account Administration

Use `oa.admin.user.search` for bounded lookup and `oa.admin.user.get` for a specific local OA user and business counts. Do not guess IDs or substitute platform IDs. Active means both local and platform active.

For `oa.admin.user.role` and `oa.admin.user.status`, use plan first with the exact target, desired state and successor if disabling a user with pending tasks. Present the target, current and new state, impacted task and approval counts and successor. Obtain explicit confirmation before confirm; send identical business parameters plus expectedDigest and confirmedChangeDigest. On 409 re-read and re-plan, then obtain new confirmation. On an unknown outcome inspect actual account status and audit metadata. Never use broad or alternate identity on 403.

The role and status scopes are distinct. No self-demotion, self-disable, last active admin removal, pending-task cancellation or batch mutation. Disabling with pending work requires a valid active successor. The platform active flag is read-only. If there are over 100 tasks, use the existing workbench to resolve the backlog first. These actions only affect OA, not the upstream Workbench directory.
