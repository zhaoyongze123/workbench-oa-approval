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
 * 确认 / 成功描边对勾：ChatGPT / Linear 标志性一笔画对勾（pathLength 0 -> 1）。
 */
export const CheckDrawIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size, animate, animateOnMount, onPointerEnter, onPointerLeave, ...rest }, ref) => {
    const { isActive, prefersReduced, svgHandlers } = useAnimatedIcon(ref, {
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
          d="M4 12 9 17 20 6"
          initial={animateOnMount && !prefersReduced ? { pathLength: 0, opacity: 0.4 } : false}
          animate={
            animateOnMount
              ? { pathLength: 1, opacity: 1 }
              : isActive
                ? { pathLength: [0, 1], opacity: [0.35, 1] }
                : { pathLength: 1, opacity: 1 }
          }
          transition={MOTION_ICON_SPRING.strokeDraw}
        />
      </svg>
    );
  },
);
CheckDrawIcon.displayName = 'CheckDrawIcon';

/**
 * 复制（双纸分离）：前景纸张向右上方轻揭，底层纸张反向微错位，传递“复刻一份”的触感。
 */
export const CopyAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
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
        <m.rect
          width="14"
          height="14"
          x="8"
          y="8"
          rx="2"
          ry="2"
          animate={isActive ? { x: 1.5, y: -1.5 } : { x: 0, y: 0 }}
          transition={MOTION_ICON_SPRING.mechanical}
        />
        <m.path
          d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"
          animate={isActive ? { x: -1.2, y: 1.2 } : { x: 0, y: 0 }}
          transition={MOTION_ICON_SPRING.mechanical}
        />
      </svg>
    );
  },
);
CopyAnimatedIcon.displayName = 'CopyAnimatedIcon';

/**
 * 删除（垃圾桶开盖）：桶身稳固不动，仅桶盖连同提手向上方掀开倾斜。
 */
export const TrashAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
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
          style={{ transformBox: 'view-box', transformOrigin: '19px 6px' }}
          animate={isActive ? { y: -1.4, rotate: 14 } : { y: 0, rotate: 0 }}
          transition={MOTION_ICON_SPRING.bouncy}
        >
          <path d="M3 6h18" />
          <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
        </m.g>
        <m.path
          d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"
          animate={isActive ? { y: 0.6 } : { y: 0 }}
          transition={MOTION_ICON_SPRING.mechanical}
        />
        <m.line
          x1="10"
          x2="10"
          y1="11"
          y2="17"
          animate={isActive ? { y: 0.6 } : { y: 0 }}
          transition={MOTION_ICON_SPRING.mechanical}
        />
        <m.line
          x1="14"
          x2="14"
          y1="11"
          y2="17"
          animate={isActive ? { y: 0.6 } : { y: 0 }}
          transition={MOTION_ICON_SPRING.mechanical}
        />
      </svg>
    );
  },
);
TrashAnimatedIcon.displayName = 'TrashAnimatedIcon';

/**
 * 保存（磁盘写盘）：顶部挡板横向轻滑、记录区稳步落位。
 */
export const SaveAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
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
        <path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
        <m.path
          d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"
          animate={isActive ? { y: -1.2 } : { y: 0 }}
          transition={MOTION_ICON_SPRING.mechanical}
        />
        <m.path
          d="M7 3v4a1 1 0 0 0 1 1h7"
          animate={isActive ? { x: 1.4 } : { x: 0 }}
          transition={MOTION_ICON_SPRING.mechanical}
        />
      </svg>
    );
  },
);
SaveAnimatedIcon.displayName = 'SaveAnimatedIcon';

/**
 * 发布版本（火箭发射）：箭身沿 45° 蓄力抬升，尾部火焰舒展脉动。
 */
export const RocketAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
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
          animate={isActive ? { x: 1.6, y: -1.6 } : { x: 0, y: 0 }}
          transition={MOTION_ICON_SPRING.bouncy}
        >
          <path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z" />
          <path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z" />
          <path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0" />
          <path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" />
        </m.g>
      </svg>
    );
  },
);
RocketAnimatedIcon.displayName = 'RocketAnimatedIcon';

/**
 * 发送 / 评论（纸飞机）：先轻蓄力回拉，再向右上方轻盈滑翔。
 */
export const SendAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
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
          animate={
            isActive
              ? { x: [0, -1, 2, 1.2], y: [0, 0.8, -2, -1.2] }
              : { x: 0, y: 0 }
          }
          transition={{ duration: 0.42, ease: MOTION_EASE.outExpo }}
        >
          <path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z" />
          <path d="m21.854 2.147-10.94 10.939" />
        </m.g>
      </svg>
    );
  },
);
SendAnimatedIcon.displayName = 'SendAnimatedIcon';

/**
 * 编辑 / 表单设计（钢笔划写）：笔身轻斜落笔，下方横线随笔尖重新绘制。
 */
export const PenLineAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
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
          d="M12 20h9"
          animate={isActive ? { pathLength: [0.2, 1] } : { pathLength: 1 }}
          transition={{ duration: 0.34, ease: MOTION_EASE.outExpo }}
        />
        <m.path
          d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z"
          style={{ transformBox: 'view-box', transformOrigin: '6px 18px' }}
          animate={isActive ? { rotate: [0, -10, 6, 0], x: [0, 1.5, 0] } : { rotate: 0, x: 0 }}
          transition={{ duration: 0.44, ease: MOTION_EASE.outExpo }}
        />
      </svg>
    );
  },
);
PenLineAnimatedIcon.displayName = 'PenLineAnimatedIcon';

/**
 * 预览 / 查看快照（眨眼聚焦）：眼睑自然轻眨，瞳孔轻扫对焦。
 */
export const EyeAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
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
          d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"
          style={{ transformBox: 'view-box', transformOrigin: '12px 12px' }}
          animate={isActive ? { scaleY: [1, 0.25, 1] } : { scaleY: 1 }}
          transition={{ duration: 0.34, ease: MOTION_EASE.outExpo }}
        />
        <m.circle
          cx="12"
          cy="12"
          r="3"
          style={{ transformBox: 'view-box', transformOrigin: '12px 12px' }}
          animate={isActive ? { scale: [1, 0.7, 1.12, 1] } : { scale: 1 }}
          transition={{ duration: 0.36, ease: MOTION_EASE.outExpo }}
        />
      </svg>
    );
  },
);
EyeAnimatedIcon.displayName = 'EyeAnimatedIcon';

/**
 * 撤销（向左回环）：回撤箭头向左蓄力弹回。
 */
export const UndoAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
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
          style={{ transformBox: 'view-box', transformOrigin: '12px 13px' }}
          animate={isActive ? { rotate: -22, x: -0.8 } : { rotate: 0, x: 0 }}
          transition={MOTION_ICON_SPRING.bouncy}
        >
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" />
        </m.g>
      </svg>
    );
  },
);
UndoAnimatedIcon.displayName = 'UndoAnimatedIcon';

/**
 * 重做（向右推进）：重做箭头向右蓄力推进。
 */
export const RedoAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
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
          style={{ transformBox: 'view-box', transformOrigin: '12px 13px' }}
          animate={isActive ? { rotate: 22, x: 0.8 } : { rotate: 0, x: 0 }}
          transition={MOTION_ICON_SPRING.bouncy}
        >
          <path d="m15 14 5-5-5-5" />
          <path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13" />
        </m.g>
      </svg>
    );
  },
);
RedoAnimatedIcon.displayName = 'RedoAnimatedIcon';

/**
 * 返回箭头：箭头与箭身协同向左轻滑回退。
 */
export const ArrowLeftAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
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
          d="m12 19-7-7 7-7"
          animate={isActive ? { x: -2.2 } : { x: 0 }}
          transition={MOTION_ICON_SPRING.bouncy}
        />
        <m.path
          d="M19 12H5"
          animate={isActive ? { x: -1.2, scaleX: 1.08 } : { x: 0, scaleX: 1 }}
          style={{ transformBox: 'view-box', transformOrigin: '19px 12px' }}
          transition={MOTION_ICON_SPRING.mechanical}
        />
      </svg>
    );
  },
);
ArrowLeftAnimatedIcon.displayName = 'ArrowLeftAnimatedIcon';

/**
 * 前进箭头：箭头与箭身协同向右轻滑指引。
 */
export const ArrowRightAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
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
          d="M5 12h14"
          animate={isActive ? { x: 1.2, scaleX: 1.08 } : { x: 0, scaleX: 1 }}
          style={{ transformBox: 'view-box', transformOrigin: '5px 12px' }}
          transition={MOTION_ICON_SPRING.mechanical}
        />
        <m.path
          d="m12 5 7 7-7 7"
          animate={isActive ? { x: 2.2 } : { x: 0 }}
          transition={MOTION_ICON_SPRING.bouncy}
        />
      </svg>
    );
  },
);
ArrowRightAnimatedIcon.displayName = 'ArrowRightAnimatedIcon';

/**
 * 新增 / 发起（加号）：阻尼弹簧 90° 旋转，传达明确的新建张力。
 */
export const PlusAnimatedIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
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
          animate={isActive ? { rotate: 90, scale: 1.08 } : { rotate: 0, scale: 1 }}
          transition={MOTION_ICON_SPRING.bouncy}
        >
          <path d="M5 12h14" />
          <path d="M12 5v14" />
        </m.g>
      </svg>
    );
  },
);
PlusAnimatedIcon.displayName = 'PlusAnimatedIcon';

/**
 * 收藏（爱心）：弹性心跳脉冲，切换收藏态时带柔和回弹。
 */
export const HeartAnimatedIcon = forwardRef<
  AnimatedIconHandle,
  AnimatedIconProps & { filled?: boolean }
>(
  (
    {
      className,
      size,
      animate,
      animateOnMount,
      filled = false,
      onPointerEnter,
      onPointerLeave,
      ...rest
    },
    ref,
  ) => {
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
          d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"
          style={{ transformBox: 'view-box', transformOrigin: '12px 12px' }}
          fill={filled ? 'currentColor' : 'none'}
          animate={
            isActive
              ? { scale: [1, 1.24, 0.94, 1.08, 1] }
              : filled
                ? { scale: [0.82, 1.15, 1] }
                : { scale: 1 }
          }
          transition={{ duration: 0.42, ease: MOTION_EASE.outExpo }}
        />
      </svg>
    );
  },
);
HeartAnimatedIcon.displayName = 'HeartAnimatedIcon';
