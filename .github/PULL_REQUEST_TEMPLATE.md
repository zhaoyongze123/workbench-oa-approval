## 关联 Issue

Closes #

## 修改摘要

-

## 领域模式

- **模式文件**：`docs/design-system/domain-patterns/README.md`
- **调研 / 真实样本 PoC / 技术选型 / 组件契约**：
- **独立评审人**：

## 领域证据矩阵

> UI 领域改动需按每项能力、格式和边界填写一行。标记为 `未验证` 的行可通过结构检查，但不代表产品验收通过，也不得描述为已完成。测试和本地样本使用仓库路径；截图/录屏可填写可直接审阅的链接（包括 CI artifact 链接）。

| 领域模式文件                                   | 能力 / 格式 / 边界 | 代表样本 | 测试文件 | 结果 | 截图 / 录屏 | 状态   | 限制 / 未验证范围 |
| ---------------------------------------------- | ------------------ | -------- | -------- | ---- | ----------- | ------ | ----------------- |
| `docs/design-system/domain-patterns/README.md` |                    |          |          |      |             | 未验证 |                   |

## 验证清单

> 仅勾选最终修改后实际执行的检查。**CI 通过不等于业务验收通过。**

- [ ] 后端：`npm run lint && npm run typecheck && npm run build && npm test`
- [ ] 契约与应用包：`node scripts/export-contract.mjs --output /tmp/oa-contract.json` 与 `npm run app:zip`
- [ ] 前端门禁：`cd frontend && npm run lint:code && npm run lint:design && npm run typecheck && npm run build`
- [ ] Playwright E2E：`npx playwright test`（控制台/页面错误为 0）
- [ ] 工作区清理：未提交临时 SQLite 文件、日志或截图

## 未验证范围与已知风险

- 明确列出本 PR 尚未验证的范围（例如 Docker 实际运行、Workbench 线上导入与操作、缺少真实样本）：
  -
