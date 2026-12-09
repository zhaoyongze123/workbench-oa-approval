# Dependency Security & Risk Acceptance Register（依赖安全与风险接受台账）

> 最近审计日期：2026-12-09  
> 治理原则：停用自动升级 PR，保留安全告警（Dependabot alerts + Dependency graph）；高风险运行时漏洞最小范围精准修复，不可达或受现有护栏有效缓解的漏洞记录风险接受依据、缓解措施与重新评估条件。

---

## 1. 已修复项：SheetJS `xlsx`（Alert #1, #2）

- **告警编号与漏洞**：
  - Alert #1：`CVE-2023-30533` / `GHSA-4r6h-8v6p-xvw6`（High，Prototype Pollution，`< 0.19.3`）
  - Alert #2：`CVE-2024-22363` / `GHSA-5pgg-2g8v-p4x9`（High，ReDoS，`< 0.20.2`）
- **处置方式**：保留现有 Excel 预览技术选型，从 SheetJS 官方 CDN 升级至 **`xlsx@0.20.3`**。
- **供应链与完整性核查**：
  - 来源：`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`
  - 锁文件完整性校验（`frontend/package-lock.json`）：`sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==`
  - 许可证：`Apache-2.0`
  - 运行时传递依赖：`0` 个（`dependencies: {}`，同时移除了旧版 `0.18.5` 遗留的 8 个传递包）
- **回归验证**：通过 `e2e/file-preview.spec.ts` 覆盖 `.xls`、`.xlsx` 工作簿预览与损坏/异常文件错误兜底提示，以及前端构建、类型检查与 Storybook 构建。

---

## 2. 通过安全护栏缓解项：`zod`（Alert #10）

- **告警编号与漏洞**：Alert #10：`CVE-2023-54404` / `GHSA-mrhx-c7xc-m3w5`（High，`< 4.6.6`，校验超大受约束集合时可能耗尽内存）
- **当前版本与路径**：`zod@3.25.76`（根目录直接运行时依赖；`zod-to-json-schema@3.25.0` 仍绑定 `zod@^3.x`）。
- **风险接受与缓解措施**：
  1. **不盲目升 v4**：`zod@4.x` 存在大版本破坏性变更且与 `zod-to-json-schema@3.25.0` 不兼容。
  2. **前置请求体大小限制**：在 `src/main.ts`（`applyBodyParsers`）显式将 `express.json` / `express.urlencoded` 请求体限制收敛至 **`256kb`**（超限直接返回 `413`）。
  3. **前置结构安全护栏**：在 `src/common/payload-limits.ts`（`PayloadStructureMiddleware`）全局拦截并校验所有请求体，在进入任何 Zod Schema 校验前强制限制：
     - 最大嵌套深度：`20` 层
     - 单数组最大长度：`500` 项
     - 单对象最大键数：`200` 个字段
     - 单请求体最大结构节点总数：`5000` 个节点
  4. **测试覆盖**：`test/payload-limits.spec.ts` 已对上述边界在单元测试与 Supertest HTTP 集成层完成验证。
- **重新评估条件**：当 `zod-to-json-schema` 及相关生态全面稳定支持 Zod v4，或未来业务需要放宽单次 JSON 请求体超过 `256kb` / 500 项数组时，重新评估升级至 `zod >= 4.6.6`。

---

## 3. 暂不升级项的风险接受台账（当前不可达 / 仅开发测试期）

| 告警 # | 依赖包（当前版本） | 依赖路径与作用域 | 漏洞与修复版本 | 风险接受依据 | 现有缓解措施 | 重新评估条件 |
| --- | --- | --- | --- | --- | --- | --- |
| **#4** | `drizzle-orm@0.44.7` | 根目录直接依赖（`runtime`） | `CVE-2026-39356` / `GHSA-gpj5-g38j-94v9`（High，`< 0.45.2`，`sql.identifier()` / `sql.as()` 转义导致 CWE-89） | 全仓 `src/` 检索确认**未使用** `sql.identifier()` 或 `sql.as()`，漏洞路径当前完全不可达 | 代码审查与 Semgrep 规范禁止拼接未转义 SQL 标识符 | 若后续版本需要引入动态 `sql.identifier()`/`sql.as()`，或安排常规后端依赖小版本升级时，升级至 `>= 0.45.2` |
| **#7, #8** | `tinypool@1.1.1` | 传递依赖：`vitest@3.2.7 -> tinypool@1.1.1`（`development`） | `CVE-2026-104848` / `CVE-2026-104849`（Critical，`<= 2.1.0` / `< 2.1.2`，worker/run options 原型污染 RCE） | 仅存在于 Vitest 测试运行器内部，不进入生产构建产物与运行时；测试仅执行仓库内可信代码 | 仅在受控本地环境与 GitHub Actions CI 运行测试，不接受外部不可信 `tinypool` 配置输入 | 当规划将 `vitest` 升级至支持 `tinypool >= 2.1.2` 的主版本时一并更新 |
| **#5, #6, #9** | `vitest@3.2.7`、`@vitest/mocker@3.2.7` | 直接/传递开发依赖（`development`） | `CVE-2026-84373`（Medium，`< 4.1.11`）、`CVE-2026-112949`（Medium，`< 4.1.12`） | 仅本地与 CI 测试运行期使用，不进入生产部署；Vitest 升级至 `4.x` 属于跨大版本变更 | 不对外暴露 Vitest 测试服务端口或 mock 端点 | 安排测试框架大版本升级窗口时评估迁移至 `vitest >= 4.1.12` |
| **#3** | `esbuild@0.18.20` | 传递依赖：`drizzle-kit@0.31.11 -> @esbuild-kit/* -> esbuild@0.18.20`（`development`） | `GHSA-67mh-4wv8-2f99`（Medium，`<= 0.24.2`，dev server 跨域读取） | 仅 `drizzle-kit` 离线生成迁移 SQL 时存在，从不启动 `esbuild` dev server；生产与前端构建均不涉及（`vite`/`tsx` 已使用 `esbuild@0.28.2`） | 禁止在开发/生产中使用旧版 `esbuild` 启动长期监听服务 | 当 `drizzle-kit` 上游移除 `@esbuild-kit/*` 依赖后随版本评估同步清理 |
