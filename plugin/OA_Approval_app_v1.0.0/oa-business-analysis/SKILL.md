---
name: oa-business-analysis
description: Analyze authorized OA approval volume, completion, efficiency, SLA and trends using bounded server-side aggregates.
---

# OA Business Analysis

Use `oa.analytics.query` only as the delegated OA administrator with the actual scope `oa:analytics:read`. On 401/403, stop and explain the authentication or authorization requirement. Do not switch users or use raw SQL.

## Query and interpretation

- Resolve the requested period to explicit UTC ISO timestamps (inclusive bounds). Maximum 366 days per call. The cohort is approvals created in that interval; status, duration, current overdue tasks and reminders are observed now, not historical point-in-time snapshots.
- Use `groupBy=overview` for KPIs, day/week/month for time trends (Monday-based SQLite week numbering), or template for counts and rates. Default limit 20, maximum 100; if truncated, state that group results are partial. Do not present a truncated group list as a complete report.
- Completion rate = (approved + rejected) / total; approval rate = approved / (approved + rejected); percentages are 0–100. Duration uses hours from creation to final update, nearest-rank median and P95. Check excluded sample count.
- For a business metric specify a real templateId and numeric field key. Only JSON numbers participate; hidden fields in any historical template version are rejected. Do not guess field IDs or units.
- For period comparisons use two equally scoped calls. Do not invent missing data, currency units or differences from historical snapshots. Personnel-level analysis and report export are not provided by this Skill yet.
