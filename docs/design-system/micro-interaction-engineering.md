# Micro-Interaction & Semantic Icon Engineering Guide

> 本规范定义了 `workbench-oa-approval` 的 **语义化路径动效图标（Semantic Path-Animated SVG Icons）** 与 **就地状态反馈（In-Place Stateful Action Feedback）** 的工程架构与开发标准。目标是形成**高内聚、低耦合、可跨项目复用**的微交互体系，让后续新增页面、按钮或迁移至其他 React 项目时，无需逐个手写动画逻辑。

---

## 1. 四层微交互工程架构

为了避免在业务页面中零散编写 hover 状态、ref 控制、定时器清理和临时 CSS 动画，全站微交互严格分为四层：

| 层级 | 模块位置 | 职责 | 耦合度约束 |
|---|---|---|---|
| **L1 物理与语义 Token 层** | `frontend/src/lib/motion.ts`、`frontend/src/index.css` | 统一弹簧物理参数（`MOTION_ICON_SPRING`）、光学模糊切换曲线（`MOTION_MORPH_TRANSITION`）、反馈驻留时长（`TRANSIENT_FEEDBACK_MS`）以及语义成功色（`--success` / `--success-foreground`） | 零 React 依赖，可独立单测与跨项目复制 |
| **L2 交互编排与反馈原语层** | `frontend/src/components/motion/IconMotionContext.tsx`、`MorphIcon.tsx`、`StatefulButton.tsx`、`CopyButton.tsx` | 提供父级交互广播（`useIconMotionHost` / `IconMotionProvider`）、图标/文案光学模糊渐变切换（`MorphIcon` / `BlurFadeText`）、标准四态按钮（`StatefulButton`）与一键复制按钮（`CopyButton`） | 只依赖 L1 Token 与基础 `<Button>`，不依赖任何 OA 业务接口 |
| **L3 语义路径动效图标层** | `frontend/src/components/motion/icons/*` | 遵循 Lucide 24×24 几何与 `lucide-animated` 模式的局部路径 SVG 动效组件（如铃壳+铃锤惯性摆动、垃圾桶开盖、柱状图错峰生长、盾牌内对勾一笔画成） | 仅依赖 `useAnimatedIcon` 基础 Hook，支持父级广播与独立悬停双模式 |
| **L4 业务装配层** | `AppShell`、`WorkbenchPage`、`TemplateStudioPage`、`SettingsAdminPage` 等 | 像使用普通 Lucide 图标一样直接替换图标，或用 `<StatefulButton>` / `<CopyButton>` 替换静态操作按钮 | **零动画样板代码**：禁止在业务页手写 hover ref、blur keyframes 或 `setTimeout` 复位 |

所有外部引用统一通过桶文件导入：

```tsx
import {
  BellAnimatedIcon,
  CopyButton,
  MorphIcon,
  SaveAnimatedIcon,
  StatefulButton,
  TrashAnimatedIcon,
} from '@/components/motion';
```

---

## 2. 核心设计机制

### 2.1 父级交互广播（零胶水代码）
- `Button`（`frontend/src/components/ui/button.tsx`）内置了 `useIconMotionHost` 与 `<IconMotionProvider>`。
- **注意 Radix `asChild` 兼容红线**：`<IconMotionProvider>` 必须包在 `<Comp>` **外侧**，绝不能包在 `<Slot>` 的 `children` 内部，确保 `<Button asChild><Link>...</Link></Button>` 始终只向 Radix `Slot` 传递单一子元素。
- 因此，**全站任意 `<Button>` 内只要放入语义图标（如 `<TrashAnimatedIcon />`）**，鼠标悬停或键盘聚焦在按钮任意区域时，内部图标的局部 SVG 路径就会自动按语义起动；按钮禁用（`disabled`）时自动静默。
- 对于非 `<Button>` 的自定义交互容器（如侧边栏 `NavLink`、画布模式切换按钮、节点卡片删除按钮），按如下标准模式接入：

```tsx
const { signal, handlers } = useIconMotionHost<HTMLAnchorElement>();

return (
  <IconMotionProvider value={signal}>
    <NavLink {...handlers} to="/notifications">
      <BellAnimatedIcon className="h-4 w-4" />
      <span>站内信</span>
    </NavLink>
  </IconMotionProvider>
);
```

### 2.2 就地状态反馈按钮（`StatefulButton` & `CopyButton`）
用于所有**触发明确操作并期望即时确认**的按钮（复制、保存草稿、校验配置、保存系统设置、催办、全部标为已读等）：
- **光学模糊渐变（Optical Blur-Fade）**：通过 `MorphIcon` 和 `BlurFadeText` 实现 `opacity + scale + filter: blur(2.5px -> 0px)` 的无跳变切换，消除硬切闪烁。
- **一笔画绿色对勾（Stroke-Drawn Checkmark）**：进入 `success` 态时自动渲染 `CheckDrawIcon`（`pathLength: 0 -> 1`）并叠加语义 `--success` 浅底描边色，驻留 `TRANSIENT_FEEDBACK_MS`（默认 1650ms）后自动复位到 `idle`。
- **双模式接入**：
  1. **React Query Mutation 模式**（推荐用于业务接口）：传入 `loading={mutation.isPending}` + `successSignal={successCount}`（在 `onSuccess` 中自增）。
  2. **Promise 托管模式**（适用于轻量异步/同步动作）：传入 `onAction={async () => ...}`，组件自动管理 `idle → loading → success / error → idle`。

```tsx
<StatefulButton
  variant="outline"
  size="sm"
  loading={saveMutation.isPending}
  successSignal={saveSuccessCount}
  idleIcon={<SaveAnimatedIcon className="h-3.5 w-3.5" />}
  idleLabel="保存草稿"
  loadingLabel="保存中…"
  successLabel="已保存"
  onClick={() => saveMutation.mutate()}
/>
```

一键复制场景直接使用 `<CopyButton>`：

```tsx
<CopyButton value={jsonText} label="复制" copiedLabel="已复制" size="sm" />
```

---

## 3. 语义图标资产目录（`ANIMATED_ICON_CATALOG`）

所有路径动效图标均以 `lucide-react` 的 24×24 viewBox、`strokeWidth={2}`、`strokeLinecap="round"`、`strokeLinejoin="round"` 为几何基准，并自带 `data-oa-icon-static="true"` 以避免与全局 CSS 刚体缩放叠加冲突。

| 分类 | 组件名 | 语义隐喻（局部路径动效） |
|---|---|---|
| **导航** | `InboxAnimatedIcon` | 托盘稳固，待办隔板轻浮回弹 |
| **导航** | `FilePlusAnimatedIcon` | 折角微动，内部加号顺滑旋出 |
| **导航** | `BellAnimatedIcon` | 铃壳摇摆，铃锤延迟半拍惯性甩动 |
| **导航** | `SlidersAnimatedIcon` | 上下旋钮沿滑轨反向微移对齐 |
| **导航** | `UsersAnimatedIcon` | 主成员稳固，协作成员弹性汇入 |
| **导航** | `BarChartAnimatedIcon` | 三根数据柱自底向上错峰生长 |
| **导航** | `ShieldCheckAnimatedIcon` | 盾体微蓄力，内部对勾一笔画重绘 |
| **导航** | `SettingsAnimatedIcon` | 精密齿轮绕轴心阻尼啮合旋转 |
| **操作** | `CheckDrawIcon` | 一笔画描边对勾（支持挂载自动绘制 + 悬停重绘） |
| **操作** | `CopyAnimatedIcon` | 前景纸张向右上方轻揭分离 |
| **操作** | `TrashAnimatedIcon` | 桶身静止，仅桶盖向上掀开并微倾 |
| **操作** | `SaveAnimatedIcon` | 顶部挡板横滑，记录区轻抬落位 |
| **操作** | `RocketAnimatedIcon` | 箭身沿 45° 航向蓄力抬升 |
| **操作** | `SendAnimatedIcon` | 纸飞机轻回拉后顺势滑翔 |
| **操作** | `PenLineAnimatedIcon` | 笔尖轻斜划写，基线同步绘制 |
| **操作** | `EyeAnimatedIcon` | 眼睑自然轻眨，瞳孔轻扫对焦 |
| **操作** | `UndoAnimatedIcon` / `RedoAnimatedIcon` | 箭头沿弧线回环 / 推进弹回 |
| **操作** | `ArrowLeftAnimatedIcon` / `ArrowRightAnimatedIcon` | 箭头与箭身协同指向滑动 |
| **操作** | `PlusAnimatedIcon` | 阻尼弹簧 90° 旋转 |
| **操作** | `HeartAnimatedIcon` | 弹性心跳脉冲与收藏填充切换 |

完整交互画廊可在 Storybook 的 `Motion / IconMicroInteractions` 中实时悬停与点击验收。

---

## 4. 新增图标与跨项目复用规范

### 4.1 如何新增一个语义路径动效图标（参考 `lucide-animated`）
1. 从 `lucide-react` 或 `lucide-animated`（`https://lucide-animated.com`）提取目标图标的标准 24×24 `<path>` / `<rect>` / `<circle>` / `<line>` 几何。
2. 在 `frontend/src/components/motion/icons/` 对应分组文件中，使用 `forwardRef<AnimatedIconHandle, AnimatedIconProps>` 与 `useAnimatedIcon` 封装组件：
   - 必须使用 `m.*`（`m.g`、`m.path` 等），**禁止使用 `motion.*`**（`MotionRoot` 启用了 `<LazyMotion features={domMax} strict>`）。
   - 外层 `<svg>` 必须展开 `getLucideSvgDefaults(size)`，确保尺寸、线宽、`aria-hidden` 与 `data-oa-icon-static="true"` 一致。
   - 优先使用 `MOTION_ICON_SPRING` 中的预设物理弹簧，避免手写随意 duration。
3. 将新图标导出并登记到 `ANIMATED_ICON_CATALOG`（`frontend/src/components/motion/icons/index.ts`），Storybook 画廊会自动收录展示。

### 4.2 跨项目迁移清单
若要在其他 React + Tailwind v4 + shadcn/ui 项目中复用整套能力，只需迁移 4 个文件/目录：
1. `frontend/src/index.css` 中的 `--success` / `--success-foreground` 语义色与 `@theme inline` 映射；
2. `frontend/src/lib/motion.ts` 中的物理曲线与 Token；
3. `frontend/src/components/motion/` 整个高内聚目录；
4. 在目标项目的 `button.tsx` 外层接入 `useIconMotionHost` + `<IconMotionProvider>`，并在应用根节点包裹 `<MotionRoot>`。

---

## 5. 性能、无障碍与合规红线

1. **零硬编码颜色**：状态色一律使用 `text-success`、`bg-success/10`、`border-success/35`、`text-destructive` 等 CSS 语义 Token，严禁写 `#hex`、`rgb()`、`rgba()`。
2. **严格遵守 `prefers-reduced-motion`**：
   - `useAnimatedIcon`、`MorphIcon`、`BlurFadeText` 与 `StatefulButton` 均接入 `useReducedMotion()`；
   - 开启减弱动态效果后，SVG 路径停留在静止态，状态切换保留颜色与文案变更但取消位移/模糊动画。
3. **只做合成层与路径动画**：优先动画 `transform`（`x/y/rotate/scale`）、`opacity`、`pathLength`，避免触发布局回流（`width/height/top/left`）。
4. **保持业务与测试选择器兼容**：`StatefulButton` 透传 `data-testid`、`aria-label`、`disabled` 等所有按钮属性，并额外输出 `data-stateful-status="idle|loading|success|error"` 便于 Playwright 自动化验收。
