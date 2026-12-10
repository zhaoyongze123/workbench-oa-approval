# Motion System Engineering (`motion-system.md`)

> 面向企业级 OA 审批工作台的 6 层前端动效工程体系，在保持现有视觉设计、页面布局、业务契约与可访问性不变的前提下，提供克制、丝滑、零布局抖动的微交互体验。

## 1. 核心原则
1. **生产力优先（Latency Budgets）**：高频操作反馈（按钮按压、复选框、菜单展开、行悬停）控制在 `90ms–150ms`；模态框与页面入场控制在 `220ms–300ms`；KPI 计数控制在 `420ms`。
2. **仅使用合成层属性（Compositor-Only）**：所有动效严格基于 `transform` 与 `opacity`，杜绝在动画中触发 `width` / `height` / `top` / `left` 的重排抖动（仅侧边栏展开收起使用受控 `transition-[width]`）。
3. **语义化无障碍降级（Reduced Motion First）**：通过全局 CSS `@media (prefers-reduced-motion: reduce)` 与 `<MotionConfig reducedMotion="user">` 双层兜底，在用户开启减弱动态效果时自动将动效归零。

## 2. 令牌定义（Layer 1）
- **CSS 变量（`frontend/src/index.css`）**：
  - 时长：`--motion-instant (90ms)`、`--motion-fast (150ms)`、`--motion-normal (220ms)`、`--motion-moderate (300ms)`、`--motion-slow (420ms)`
  - 缓动：`--ease-out-expo`、`--ease-out-quint`、`--ease-in-out-cubic`、`--ease-spring-snappy`
- **TypeScript 令牌与纯函数（`frontend/src/lib/motion.ts`）**：
  - `MOTION_DURATION`、`MOTION_EASE`、`MOTION_SPRING`（`indicator` / `snappy` / `gentle`）、`MOTION_STAGGER`、`TOP_LOADER_DELAY_MS (150ms)`
  - 纯函数：`getStaggerDelay`、`clampMotionDuration`、`getSlideDirectionOffset`、`formatAnimatedNumber`、`shouldIgnoreShortcutTarget`

## 3. 动效原语（Layer 2）
位于 `frontend/src/components/motion/MotionPrimitives.tsx`：
- `MotionRoot`：统一挂载 `<MotionConfig reducedMotion="user">` 与 `<LazyMotion features={domMax} strict>`。
- `PageTransition`：路由切换轻量级淡入上移（`6px -> 0`）。
- `StaggerItem`：有上限的卡片/通知错峰入场（单步 `32ms`，封顶 `220ms`）。
- `PresenceSlide`：批量审批栏、草稿恢复横幅、高级选项展开、评论操作栏等条件容器的平滑显隐。
- `AnimatedNumber`：支持 `tabular-nums` 与指数缓出的 KPI 数字过渡。
- `CountTick`：120ms 纵向数字跳动与 `tabular-nums`，用于侧边栏未读徽标、工作台 Tab 计数、批量勾选计数和评论计数。
- `SegmentedFilter`：带共享元素滑动胶囊（`layoutId`）的苹果/Linear 风格分段筛选条。
- `TopLoadingBar`：挂载于 `AppShell` 顶栏底部的 `2px` 细进度条，联动 TanStack Query `useIsFetching()`，默认延迟 `150ms` 才显现，避免高速请求闪烁。

## 4. UI 基础组件与业务编排（Layer 3–5）
- **基础交互控件（`frontend/src/components/ui/*` & `frontend/src/index.css`）**：
  - `Button` / `Checkbox`：按压微缩反馈（`active:scale-[0.98]` / `active:scale-90`）与勾选弹性弹出；全局 `focus-visible` 焦点环平滑过渡。
  - `Tabs`：`TabsList` 内置基于 DOM 测量与 `ResizeObserver`/`MutationObserver` 的丝滑滑动指示胶囊，零 API 侵入兼容 Flex 与 Grid 布局。
  - `Dialog` / `Sheet` / `Popover` / `Select`：同步 `backdrop-blur-[2px]`、`ring-1 ring-border/60 shadow-2xl` 层次深度与 `data-[state="open"]` / `data-side` 方向性入场；关闭态不播退场动画并设置 `pointer-events: none`，由 Radix 即时卸载，避免残留节点拦截关闭后的下一点击；`Sheet` 含细微景深缩放（`0.992 -> 1`）。
  - `Skeleton` & `.oa-motion-error-shake`：主题自适应 `color-mix` 扫光骨架屏，以及校验失败时克制的单次 `±4px` 轻微横向提示（减弱动效模式下自动静默）。
- **壳层连续性与页面编排**：
  - `App` & `AppShell`：同用户路由切换时 `IdentityCacheBoundary` 在后台静默校验 `/api/me` 而不卸载 `<AppShell>`，彻底消除跨路由闪烁并保留完整的跨账号缓存隔离；侧边栏 `layoutId="oa-sidebar-active-pill"` 跨路由真正丝滑滑行，折叠图标带方向反馈。
  - `WorkbenchPage`：支持 `/` 快捷键直达搜索框（未聚焦且为空时显示 `/` 提示键帽）与 `Escape` 清空失焦、Tab 与批量计数 `CountTick`、拉取态柔和透明度过渡。
  - `InstanceDetailSheet` & `StatusBadge` & `approval-detail/*`：骨架屏到正文 `AnimatePresence` 150ms 交叉淡变、状态徽标平滑切换、时间线有上限微错峰入场、新评论 `layout="position"` 滑入。
  - `NewApprovalPage` & `TemplatesListPage` & `NotificationsPage`：`SegmentedFilter` 滑动分类胶囊、收藏模板 `layout="position"` 平滑升至顶部、切换模板右侧表单 `140ms` 淡入淡出、动态审批流预览 `AnimatePresence` 过渡、站内信已读 `popLayout` 平滑折叠与 `TemplatesListPage` 高级选项 `180°` 旋转箭头。
  - **表单与流程设计器（`FormCanvas` / `FieldInspector` / `InlineNodeAdder` / `OaNodeCard`）**：画布字段悬浮工具条位移显隐、桌面/移动端预览宽度平滑插值、设计/预览模式交叉淡变、属性面板切换字段微淡变、流程加号按钮 `45°` 旋转与弹出菜单方向入场。

## 5. Component-level micro-interactions（#125）

- 使用 `data-oa-icon-motion` 声明明确的操作语义：forward/back/up/down/external、refresh/undo、copy/edit、close、add/remove/favorite。仅真实可操作控件的直属标记图标响应悬停与按压；非交互装饰、危险操作、拖拽手柄保持稳定。悬停仅启用于精确指针，禁用和忙碌态不响应。
- 不使用全局 SVG hover，不引入额外动画依赖；CSS individual transform 属性与现有 Motion transform 分离，复用时长与缓动 token。按压状态不得等待动画结束才执行操作。
- 收藏使用真实查询状态及 aria-pressed；刷新使用真实 fetching 状态，不用悬停表示请求成功。Check 线条绘制只在真实勾选/选中出现时播放。
- 减弱动效同时处理固定 Tailwind duration、animate utilities 和按压 scale；不改变焦点、语义、状态或 Radix 关闭生命周期。
- Storybook: `Motion/IconMicroInteractions` 覆盖语义图标、选择、禁用与忙碌。逐业务页面、浏览器、管理员/普通成员及截图/录屏验收另见 #125；未实测不得视为已验收。
