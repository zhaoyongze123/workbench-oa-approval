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
| `oa.approval.withdraw` | `POST` | `/api/actions/approvals/{id}/withdraw` | `oa:write` | `write` |
| `oa.approval.comment` | `POST` | `/api/actions/approvals/{id}/comments` | `oa:write` | `write` |
