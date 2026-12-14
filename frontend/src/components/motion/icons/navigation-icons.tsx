import { forwardRef } from 'react';
import { m } from 'motion/react';
import { MOTION_EASE, MOTION_ICON_SPRING } from '@/lib/motion';
import {
  getLucideSvgDefaults,
  useAnimatedIcon,
  type AnimatedIconHandle,
  type AnimatedIconProps,
} from './base';

/**
 * 审批工作台（收件箱）：托盘稳固落位，内部收件隔板与待办单据轻盈上浮回弹。
 */
export const InboxAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size, animate, animateOnMount, onPointerEnter, onPointerLeave, ...rest }, ref) => {
    const { isActive, svgHandlers } = useAnimatedIcon(ref, {
      animate,
      animateOnMount,
      onPointerEnter,
      onPointerLeave,
    });
    return (
      <svg
        {...getLucideSvgDefaults(size)}
        {...svgHandlers}
        className={className}
        {...rest}
      >
        <m.polyline
          points="22 12 16 12 14 15 10 15 8 12 2 12"
          animate={isActive ? { y: [0, 1.4, -0.4, 0] } : { y: 0 }}
          transition={{ duration: 0.42, ease: MOTION_EASE.outExpo }}
        />
        <m.path
          d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"
          style={{ transformBox: 'view-box', transformOrigin: '12px 16px' }}
          animate={isActive ? { y: [0, -1.2, 0] } : { y: 0 }}
          transition={{ type: 'tween', duration: 0.36, ease: MOTION_EASE.outExpo }}
        />
      </svg>
    );
  },
);
InboxAnimatedIcon.displayName = 'InboxAnimatedIcon';

/**
 * 发起审批（新建表单文档）：纸张折角微动，内部新建「+」号以弹簧顺滑旋出并绘制。
 */
export const FilePlusAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size, animate, animateOnMount, onPointerEnter, onPointerLeave, ...rest }, ref) => {
    const { isActive, svgHandlers } = useAnimatedIcon(ref, {
      animate,
      animateOnMount,
      onPointerEnter,
      onPointerLeave,
    });
    return (
      <svg
        {...getLucideSvgDefaults(size)}
        {...svgHandlers}
        className={className}
        {...rest}
      >
        <path d="M4 22h14a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v4" />
        <m.path
          d="M14 2v4a2 2 0 0 0 2 2h4"
          style={{ transformBox: 'view-box', transformOrigin: '14px 8px' }}
          animate={isActive ? { scale: [1, 1.08, 1] } : { scale: 1 }}
          transition={{ type: 'tween', duration: 0.34, ease: MOTION_EASE.outExpo }}
        />
        <m.g
          style={{ transformBox: 'view-box', transformOrigin: '6px 15px' }}
          animate={isActive ? { rotate: 90, scale: 1.14 } : { rotate: 0, scale: 1 }}
          transition={MOTION_ICON_SPRING.bouncy}
        >
          <path d="M3 15h6" />
          <path d="M6 12v6" />
        </m.g>
      </svg>
    );
  },
);
FilePlusAnimatedIcon.displayName = 'FilePlusAnimatedIcon';

/**
 * 站内信 / 催办（铃铛）：铃壳绕顶部支点轻摆，内部铃锤延迟半拍惯性甩动。
 */
export const BellAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size, animate, animateOnMount, onPointerEnter, onPointerLeave, ...rest }, ref) => {
    const { isActive, svgHandlers } = useAnimatedIcon(ref, {
      animate,
      animateOnMount,
      onPointerEnter,
      onPointerLeave,
    });
    return (
      <svg
        {...getLucideSvgDefaults(size)}
        {...svgHandlers}
        className={className}
        {...rest}
      >
        <m.path
          d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"
          style={{ transformBox: 'view-box', transformOrigin: '12px 3px' }}
          animate={isActive ? { rotate: [0, -14, 12, -7, 3, 0] } : { rotate: 0 }}
          transition={{ duration: 0.56, ease: MOTION_EASE.outExpo }}
        />
        <m.path
          d="M10.3 21a1.94 1.94 0 0 0 3.4 0"
          style={{ transformBox: 'view-box', transformOrigin: '12px 17px' }}
          animate={
            isActive
              ? { x: [0, -1.4, 1.5, -0.8, 0.3, 0], rotate: [0, -18, 16, -9, 4, 0] }
              : { x: 0, rotate: 0 }
          }
          transition={{ duration: 0.6, delay: 0.04, ease: MOTION_EASE.outExpo }}
        />
      </svg>
    );
  },
);
BellAnimatedIcon.displayName = 'BellAnimatedIcon';

/**
 * 模板管理 / 筛选配置（滑块控制）：轨道稳固，上下两个滑块旋钮沿轨道反向顺滑滑动。
 */
export const SlidersAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size, animate, animateOnMount, onPointerEnter, onPointerLeave, ...rest }, ref) => {
    const { isActive, svgHandlers } = useAnimatedIcon(ref, {
      animate,
      animateOnMount,
      onPointerEnter,
      onPointerLeave,
    });
    return (
      <svg
        {...getLucideSvgDefaults(size)}
        {...svgHandlers}
        className={className}
        {...rest}
      >
        <line x1="20" x2="14" y1="7" y2="7" />
        <line x1="10" x2="4" y1="7" y2="7" />
        <line x1="20" x2="10" y1="17" y2="17" />
        <line x1="6" x2="4" y1="17" y2="17" />
        <m.circle
          cx="17"
          cy="17"
          r="3"
          animate={isActive ? { x: -4 } : { x: 0 }}
          transition={MOTION_ICON_SPRING.mechanical}
        />
        <m.circle
          cx="7"
          cy="7"
          r="3"
          animate={isActive ? { x: 4 } : { x: 0 }}
          transition={MOTION_ICON_SPRING.mechanical}
        />
      </svg>
    );
  },
);
SlidersAnimatedIcon.displayName = 'SlidersAnimatedIcon';

/**
 * 用户管理（多成员）：主成员稳固，右侧协作成员向中心弹性汇入。
 */
export const UsersAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size, animate, animateOnMount, onPointerEnter, onPointerLeave, ...rest }, ref) => {
    const { isActive, svgHandlers } = useAnimatedIcon(ref, {
      animate,
      animateOnMount,
      onPointerEnter,
      onPointerLeave,
    });
    return (
      <svg
        {...getLucideSvgDefaults(size)}
        {...svgHandlers}
        className={className}
        {...rest}
      >
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <m.g
          animate={isActive ? { x: [-2.5, 0.5, 0] } : { x: 0 }}
          transition={{ type: 'tween', duration: 0.38, ease: MOTION_EASE.outExpo }}
        >
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </m.g>
      </svg>
    );
  },
);
UsersAnimatedIcon.displayName = 'UsersAnimatedIcon';

/**
 * 统计分析（柱状图）：坐标轴稳固，三根数据柱自底向上错峰弹性生长。
 */
export const BarChartAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size, animate, animateOnMount, onPointerEnter, onPointerLeave, ...rest }, ref) => {
    const { isActive, svgHandlers } = useAnimatedIcon(ref, {
      animate,
      animateOnMount,
      onPointerEnter,
      onPointerLeave,
    });
    return (
      <svg
        {...getLucideSvgDefaults(size)}
        {...svgHandlers}
        className={className}
        {...rest}
      >
        <path d="M3 3v16a2 2 0 0 0 2 2h16" />
        <m.path
          d="M8 17v-3"
          style={{ transformBox: 'view-box', transformOrigin: '8px 17px' }}
          animate={isActive ? { scaleY: [0.35, 1.25, 1] } : { scaleY: 1 }}
          transition={{ duration: 0.36, delay: 0, ease: MOTION_EASE.outExpo }}
        />
        <m.path
          d="M13 17V9"
          style={{ transformBox: 'view-box', transformOrigin: '13px 17px' }}
          animate={isActive ? { scaleY: [0.35, 1.15, 1] } : { scaleY: 1 }}
          transition={{ duration: 0.38, delay: 0.06, ease: MOTION_EASE.outExpo }}
        />
        <m.path
          d="M18 17V5"
          style={{ transformBox: 'view-box', transformOrigin: '18px 17px' }}
          animate={isActive ? { scaleY: [0.35, 1.1, 1] } : { scaleY: 1 }}
          transition={{ duration: 0.4, delay: 0.12, ease: MOTION_EASE.outExpo }}
        />
      </svg>
    );
  },
);
BarChartAnimatedIcon.displayName = 'BarChartAnimatedIcon';

/**
 * 权限管理 / 校验配置（盾牌对勾）：盾体轻微蓄力，内部对勾重新一笔画完成。
 */
export const ShieldCheckAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size, animate, animateOnMount, onPointerEnter, onPointerLeave, ...rest }, ref) => {
    const { isActive, svgHandlers } = useAnimatedIcon(ref, {
      animate,
      animateOnMount,
      onPointerEnter,
      onPointerLeave,
    });
    return (
      <svg
        {...getLucideSvgDefaults(size)}
        {...svgHandlers}
        className={className}
        {...rest}
      >
        <m.path
          d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"
          style={{ transformBox: 'view-box', transformOrigin: '12px 12px' }}
          animate={isActive ? { scale: [1, 1.05, 1] } : { scale: 1 }}
          transition={{ type: 'tween', duration: 0.34, ease: MOTION_EASE.outExpo }}
        />
        <m.path
          d="m9 12 2 2 4-4"
          initial={{ pathLength: 1, opacity: 1 }}
          animate={isActive ? { pathLength: [0, 1], opacity: [0.3, 1] } : { pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.34, ease: MOTION_EASE.outExpo }}
        />
      </svg>
    );
  },
);
ShieldCheckAnimatedIcon.displayName = 'ShieldCheckAnimatedIcon';

/**
 * 系统设置（齿轮）：齿轮环绕轴心阻尼啮合转动 90°，中心轴承稳固微动。
 */
export const SettingsAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size, animate, animateOnMount, onPointerEnter, onPointerLeave, ...rest }, ref) => {
    const { isActive, svgHandlers } = useAnimatedIcon(ref, {
      animate,
      animateOnMount,
      onPointerEnter,
      onPointerLeave,
    });
    return (
      <svg
        {...getLucideSvgDefaults(size)}
        {...svgHandlers}
        className={className}
        {...rest}
      >
        <m.g
          style={{ transformBox: 'view-box', transformOrigin: '12px 12px' }}
          animate={isActive ? { rotate: 90 } : { rotate: 0 }}
          transition={MOTION_ICON_SPRING.fluid}
        >
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </m.g>
      </svg>
    );
  },
);
SettingsAnimatedIcon.displayName = 'SettingsAnimatedIcon';
