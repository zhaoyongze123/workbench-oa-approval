import type { ComponentType } from 'react';
import {
  ArrowLeftAnimatedIcon,
  ArrowRightAnimatedIcon,
  CheckDrawIcon,
  CopyAnimatedIcon,
  EyeAnimatedIcon,
  HeartAnimatedIcon,
  PenLineAnimatedIcon,
  PlusAnimatedIcon,
  RedoAnimatedIcon,
  RocketAnimatedIcon,
  SaveAnimatedIcon,
  SendAnimatedIcon,
  TrashAnimatedIcon,
  UndoAnimatedIcon,
} from './action-icons';
import {
  BarChartAnimatedIcon,
  BellAnimatedIcon,
  FilePlusAnimatedIcon,
  InboxAnimatedIcon,
  SettingsAnimatedIcon,
  ShieldCheckAnimatedIcon,
  SlidersAnimatedIcon,
  UsersAnimatedIcon,
} from './navigation-icons';
import type { AnimatedIconProps } from './base';

export {
  getLucideSvgDefaults,
  useAnimatedIcon,
  type AnimatedIconHandle,
  type AnimatedIconProps,
} from './base';

export {
  BarChartAnimatedIcon,
  BellAnimatedIcon,
  FilePlusAnimatedIcon,
  InboxAnimatedIcon,
  SettingsAnimatedIcon,
  ShieldCheckAnimatedIcon,
  SlidersAnimatedIcon,
  UsersAnimatedIcon,
} from './navigation-icons';

export {
  ArrowLeftAnimatedIcon,
  ArrowRightAnimatedIcon,
  CheckDrawIcon,
  CopyAnimatedIcon,
  EyeAnimatedIcon,
  HeartAnimatedIcon,
  PenLineAnimatedIcon,
  PlusAnimatedIcon,
  RedoAnimatedIcon,
  RocketAnimatedIcon,
  SaveAnimatedIcon,
  SendAnimatedIcon,
  TrashAnimatedIcon,
  UndoAnimatedIcon,
} from './action-icons';

export interface AnimatedIconCatalogEntry {
  id: string;
  label: string;
  category: 'navigation' | 'action';
  metaphor: string;
  Icon: ComponentType<AnimatedIconProps>;
}

/**
 * Single source of truth registry for Storybook documentation and cross-project auditing.
 */
export const ANIMATED_ICON_CATALOG: AnimatedIconCatalogEntry[] = [
  { id: 'inbox', label: '审批工作台', category: 'navigation', metaphor: '托盘稳固，待办隔板轻浮回弹', Icon: InboxAnimatedIcon },
  { id: 'file-plus', label: '发起审批', category: 'navigation', metaphor: '折角微动，内部加号顺滑旋出', Icon: FilePlusAnimatedIcon },
  { id: 'bell', label: '站内信 / 催办', category: 'navigation', metaphor: '铃壳摇摆，铃锤延迟半拍惯性甩动', Icon: BellAnimatedIcon },
  { id: 'sliders', label: '模板管理 / 筛选', category: 'navigation', metaphor: '上下旋钮沿滑轨反向对齐', Icon: SlidersAnimatedIcon },
  { id: 'users', label: '用户管理', category: 'navigation', metaphor: '主成员稳固，协作成员弹性汇入', Icon: UsersAnimatedIcon },
  { id: 'bar-chart', label: '统计分析', category: 'navigation', metaphor: '三根数据柱自底向上错峰生长', Icon: BarChartAnimatedIcon },
  { id: 'shield-check', label: '权限管理 / 校验', category: 'navigation', metaphor: '盾体微蓄力，内部对勾重新一笔画成', Icon: ShieldCheckAnimatedIcon },
  { id: 'settings', label: '系统设置', category: 'navigation', metaphor: '精密齿轮绕轴心阻尼啮合旋转', Icon: SettingsAnimatedIcon },
  { id: 'check-draw', label: '确认 / 同意', category: 'action', metaphor: 'ChatGPT 风格一笔画描边对勾', Icon: CheckDrawIcon },
  { id: 'copy', label: '复制 / 重新发起', category: 'action', metaphor: '前景纸张向右上方轻揭分离', Icon: CopyAnimatedIcon },
  { id: 'trash', label: '删除', category: 'action', metaphor: '桶身不动，仅桶盖向上掀开倾斜', Icon: TrashAnimatedIcon },
  { id: 'save', label: '保存草稿', category: 'action', metaphor: '顶部挡板横滑，记录区微抬落位', Icon: SaveAnimatedIcon },
  { id: 'rocket', label: '发布版本', category: 'action', metaphor: '箭身沿 45° 蓄力抬升', Icon: RocketAnimatedIcon },
  { id: 'send', label: '发送 / 评论', category: 'action', metaphor: '纸飞机轻回拉后顺势滑翔', Icon: SendAnimatedIcon },
  { id: 'pen-line', label: '设计画布 / 编辑', category: 'action', metaphor: '笔尖轻斜划写，基线同步绘制', Icon: PenLineAnimatedIcon },
  { id: 'eye', label: '真实预览 / 快照', category: 'action', metaphor: '眼睑自然轻眨，瞳孔轻扫对焦', Icon: EyeAnimatedIcon },
  { id: 'undo', label: '撤销 / 撤回', category: 'action', metaphor: '箭头向左回环蓄力弹回', Icon: UndoAnimatedIcon },
  { id: 'redo', label: '重做', category: 'action', metaphor: '箭头向右推进回弹', Icon: RedoAnimatedIcon },
  { id: 'arrow-left', label: '返回', category: 'action', metaphor: '箭头与箭身协同向左轻滑', Icon: ArrowLeftAnimatedIcon },
  { id: 'arrow-right', label: '前往 / 下一步', category: 'action', metaphor: '箭头与箭身协同向右指引', Icon: ArrowRightAnimatedIcon },
  { id: 'plus', label: '新增', category: 'action', metaphor: '阻尼弹簧 90° 旋转', Icon: PlusAnimatedIcon },
  { id: 'heart', label: '收藏', category: 'action', metaphor: '弹性心跳脉冲', Icon: HeartAnimatedIcon },
];
