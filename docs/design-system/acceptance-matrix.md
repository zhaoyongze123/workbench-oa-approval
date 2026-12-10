# Design & UI Acceptance Matrix (`workbench-oa-approval`)

| Check Category | Verification Method | Pass Criteria |
|---|---|---|
| **Complex Domain Evidence Structure** | PR `Domain Evidence Matrix` + `node scripts/check-domain-evidence.mjs` | UI domain changes link a repository domain pattern and Issue; each claimed capability/format/boundary maps to a sample, test file, result, browser screenshot/video, status, and limitation. `未验证` is structurally allowed but is not product acceptance. |
| **Independent Product Review** | Reviewer inspects the real-sample PoC, tests, browser artifacts, role/state coverage, and limitations | Review confirms evidence covers the stated acceptance criteria. The structural CI gate and a passing test/build do not establish sample representativeness, visual quality, or business correctness. |
| **Static Design Gate** | `cd frontend && npm run lint:design` | 0 violations (`raw-table`, `raw-select`, `raw-checkbox`, `raw-range`, `hardcoded-color`, `harsh-border`) |
| **Code & Hook Quality** | `cd frontend && npm run lint:code` | 0 ESLint errors on `src/**/*.{ts,tsx}` |
| **Type Safety & Bundle** | `cd frontend && npm run typecheck && npm run build` | Clean `tsc -b` & Vite production build |
| **Visual Hierarchy** | Screenshot inspection (`1440px` desktop & `390px` mobile) | Low-contrast `--border` hairlines (no harsh black boxes), no subtitles under page titles, balanced density |
| **Theme Compatibility** | Light (`:root`) & Dark (`.dark`) toggle | All text, inputs, badges, and borders maintain legible contrast |
| **Real E2E Flow** | `npx playwright test` | Submit, approve/reject, template draft/publish, notifications pass with 0 console/page errors; CI retains available screenshots and failure traces/videos for 7 days from public/synthetic fixtures. Artifact retention does not perform visual review. |
| **Mixed-Size Grid & DnD Regression** | `e2e/form-studio-layout-dnd.spec.ts` + video/screenshots | Zero card overlap, single-line long title truncation, no `scale` transform during drag, container-width `< 512px` stacks to 1 col, undo/redo restores layout & order |
| **Form Rules E2E & Backend Consistency** | `e2e/form-rules-end-to-end.spec.ts` + `test/form-rules-engine.spec.ts` | No-code condition builder -> preview -> publish -> submit with hidden required field succeeds on backend; stage permissions cannot be bypassed |
| **Keyboard & A11y** | Keyboard drag (`KeyboardSensor`) + `aria-label` + `focus-within` | Icon buttons labeled, floating toolbars keyboard-reachable, sortable handles support Space/Arrow sorting |

## UX Craftsmanship 纵向验收（#133）

状态：以下均为验收要求，人工核验尚未执行。已有 E2E 或 Storybook 仅是辅助证据，不代表真实样本已通过。

| 页面 / 组件 | 状态与操作 | 必查体验、恢复和边界 | 证据入口 |
|---|---|---|---|
| 全局侧栏、顶栏、命令面板 | 折叠 / 展开、Tooltip、Ctrl/Cmd+K、Esc、前进后退、身份切换、刷新关闭 | 图标对齐、无布局跳动、键盘触发/焦点返回、仅授权入口、取消后保留编辑、切换后无旧用户状态 | ux-craftsmanship.spec.ts、Tooltip Storybook |
| 审批工作台 | 正常、加载、空结果、失败重试、筛选、返回 | 骨架与表格高度稳定；回到原筛选及滚动位置；不显示上一个身份的数据 | ux-craftsmanship.spec.ts、workbench 相关 E2E |
| 发起审批、RJSF 表单 | 未填、草稿恢复/丢弃、关联规则、自选审批人、提交中/成功/失败、模板权限变化 | 输入不被后台刷新覆盖；校验定位；拒绝重复提交；其他窗口新草稿不被删除；离开提示 | form-rules-end-to-end.spec.ts、审批链路 E2E |
| 审批详情、附件、意见 | 加载、权限拒绝、预览、处理中、驳回/撤销、编辑后离开 | 附件预览可键盘操作，状态语义清楚；失败可恢复；弹层关闭焦点归还；不误执行审批 | 审批及附件相关 E2E |
| 模板管理 | 搜索、空结果、创建、启停、失败、返回 | 按钮禁用状态与请求一致；创建成功后才跳转；返回保留筛选 | 模板相关 E2E |
| 表单设计器 | 拖拽、选择、规则、撤销重做、未保存、保存/发布/冲突 | 混合网格不重叠；不吞掉后续编辑；滚动区独立；键盘排序与聚焦 | form-studio-layout-dnd.spec.ts、form-rules-end-to-end.spec.ts |
| 流程设计器 | 节点新增/删除、菜单、属性、连接、校验、发布 | 点按/拖动自然；操作提示准确；弹层不越界；失败不丢编辑 | 流程设计相关 E2E |
| 站内信 | 未读/已读、并发操作、失败、刷新、跳转详情 | 计数与服务端一致；不覆盖别的请求；异常可重试 | 通知相关 E2E |
| 用户、部门、用户组 | 搜索、分页、编辑、授权、禁用/失败 | 操作确认、权限不泄漏；弹层焦点、反馈、取消后数据一致 | 用户管理相关 E2E |
| 权限管理 | 选择模板、策略编辑、保存冲突、无权限 | 权限切换清晰；键盘可达；401/403 不显示受限数据 | 权限相关 E2E |
| 统计分析 | 加载、空数据、筛选、图表提示 | 图表不溢出、不持续重排；禁用动效仍可读 | 统计相关 E2E |
| 系统设置 | 修改、切 Tab 取消/放弃、保存失败、备份 | 取消后不会再次自动打开确认框；保存状态准确；危险操作确认 | track5-settings.spec.ts |
| 个人中心 | 偏好编辑、跨会话冲突、收藏回滚、退出 | PATCH/PUT/ACE 同一摘要；冲突明确重读/重应用，不静默覆盖；超限输入不截断 | personal-center-92.spec.ts、ux-craftsmanship.spec.ts、workbench-integration.spec.ts |
| 共享组件 | Button、Tooltip、Dialog、Sheet、Select、表单、Skeleton、Toast | hover/focus/active/disabled/loading/error、亮暗主题、减少动效、触摸、窄屏；无重叠或不可达控件 | Storybook、UX 页面截图、录屏 |

每行必须同时在真实浏览器检查 1440×900、390×844、亮/暗、键盘和减少动效；按实际业务支持情况验证窄屏设计器的可操作区域。性能检查使用 Chromium Performance trace：观察长任务、布局/绘制、重复请求、滚动掉帧、响应延迟及内存增长；记录机器/浏览器、样本规模、操作、实测值与问题，不用一次合成测试代替真实性能结论。

### 隔离执行与证据

在独立 worktree（不要在 3108 演示工作目录构建）：

```bash
npm ci
npm --prefix frontend ci
npm run build
npm --prefix frontend run build
npx playwright install chromium
npm run ux:acceptance
# 有界面复核：npm run ux:acceptance -- --headed
# 全量回归：npm run ux:acceptance -- --all
npm --prefix frontend run storybook -- --port 6007
npx playwright show-report
```

默认只绑定 127.0.0.1:3109，拒绝 3108，数据库/上传/备份均为独立临时目录；已占用端口直接失败，不复用已有服务。用 `OA_E2E_PORT=3110` 改用其他空闲端口。截图、录屏、Playwright trace 和 Chromium Performance trace 保存在 test-results；报告在 playwright-report。只提交合成/脱敏证据，实际 Workbench 会话或客户数据不得录入公开产物。浏览器本地草稿冲突检测是 best effort，localStorage 无原子跨标签 CAS；服务器偏好摘要是事务内严格校验。非自愿身份失效优先清理会话，不允许用未保存提示阻拦安全退出。

安全扫描说明：历史提交 `f7c09aa` 的统计指标名称 `overduePendingCount` 被 generic-api-key 误判；仅对该固定 fingerprint 做排除，不禁用规则、不扩大路径排除。CI 使用脱敏详细日志，其他发现继续阻断。

### RC 统一采集补充

#136 为唯一候选；不单独合并或验收 #133。专项脚本覆盖普通成员及管理员页面、连续 Tab 切换、弹窗/抽屉快速开关、设计器实际拖拽与流程节点菜单、深色与窄屏减弱动效。每场景输出 rAF FPS、帧间隔 P95/最大值、超过 32ms 的间隔数、Event Timing 合成交互 INP 候选、场景 CLS、长任务与 CDP 原始 Trace；无样本输出 null，非真实用户 INP 或 compositor FPS，不以 CI 数字宣称性能达标。真实触摸/读屏、生产规模、完整业务视觉与 Workbench 联调仍需本地验收。
