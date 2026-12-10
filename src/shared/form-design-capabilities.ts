// 前后端和Agent能力发现共用真实控件清单，避免新增控件后契约漂移。
export type OaControlType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'currency'
  | 'select'
  | 'multiselect'
  | 'switch'
  | 'date'
  | 'daterange'
  | 'user'
  | 'dept'
  | 'attachment'
  | 'subtable'
  | 'divider'
  | 'note';

export type OaControlCategory = 'basic' | 'business' | 'layout';

export interface OaControlMeta {
  type: OaControlType;
  label: string;
  category: OaControlCategory;
  defaultTitle: string;
  defaultPlaceholder?: string;
  deprecated?: boolean;
}

export const CONTROL_CATALOG: OaControlMeta[] = [
  {
    type: 'text',
    label: '单行文本',
    category: 'basic',
    defaultTitle: '文本字段',
    defaultPlaceholder: '请输入',
  },
  {
    type: 'textarea',
    label: '多行文本',
    category: 'basic',
    defaultTitle: '详细说明',
    defaultPlaceholder: '请输入详细说明',
  },
  {
    type: 'number',
    label: '数字',
    category: 'basic',
    defaultTitle: '数量',
    defaultPlaceholder: '0',
  },
  {
    type: 'currency',
    label: '金额',
    category: 'basic',
    defaultTitle: '金额（元）',
    defaultPlaceholder: '0.00',
  },
  { type: 'select', label: '单选框', category: 'basic', defaultTitle: '单选项' },
  { type: 'multiselect', label: '多选框', category: 'basic', defaultTitle: '多选项' },
  { type: 'switch', label: '开关', category: 'basic', defaultTitle: '是否确认' },
  {
    type: 'date',
    label: '日期',
    category: 'basic',
    defaultTitle: '日期',
    defaultPlaceholder: '请选择日期',
  },
  { type: 'daterange', label: '日期区间', category: 'basic', defaultTitle: '起止日期' },
  { type: 'user', label: '选人', category: 'business', defaultTitle: '相关人员' },
  {
    type: 'dept',
    label: '选部门',
    category: 'business',
    defaultTitle: '所属部门',
    deprecated: true,
  },
  { type: 'attachment', label: '附件', category: 'business', defaultTitle: '相关附件' },
  { type: 'subtable', label: '明细子表', category: 'business', defaultTitle: '费用明细' },
  { type: 'divider', label: '分组分割线', category: 'layout', defaultTitle: '基本信息' },
  { type: 'note', label: '说明文字', category: 'layout', defaultTitle: '填写提示' },
];
