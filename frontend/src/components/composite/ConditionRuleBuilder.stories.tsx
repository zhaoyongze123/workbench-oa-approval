import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  ConditionRuleBuilder,
  type ConditionFieldMeta,
} from './ConditionRuleBuilder';
import type { OaConditionGroup } from '../../../../src/shared/form-rules/index.js';

const DEMO_FIELDS: ConditionFieldMeta[] = [
  {
    key: 'expenseType',
    label: '报销类型',
    valueType: 'select',
    options: [
      { label: '差旅报销', value: '差旅报销' },
      { label: '日常办公', value: '日常办公' },
      { label: '招待费', value: '招待费' },
    ],
  },
  { key: 'amount', label: '报销金额', valueType: 'number' },
  { key: 'isUrgent', label: '是否加急', valueType: 'boolean' },
  { key: 'travelDate', label: '出行日期', valueType: 'date' },
  { key: 'reason', label: '申请说明', valueType: 'text' },
];

const meta: Meta<typeof ConditionRuleBuilder> = {
  title: 'Composite/ConditionRuleBuilder',
  component: ConditionRuleBuilder,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj<typeof ConditionRuleBuilder>;

function InteractiveBuilder({ initial }: { initial: OaConditionGroup }) {
  const [group, setGroup] = useState<OaConditionGroup>(initial);
  return (
    <div className="max-w-2xl space-y-3 rounded-lg border bg-card p-4">
      <ConditionRuleBuilder
        fields={DEMO_FIELDS}
        value={group}
        onChange={setGroup}
      />
      <pre className="rounded-md border bg-muted/30 p-2 text-[11px] text-muted-foreground">
        {JSON.stringify(group, null, 2)}
      </pre>
    </div>
  );
}

export const NestedAndOr: Story = {
  render: () => (
    <InteractiveBuilder
      initial={{
        combinator: 'and',
        rules: [
          { field: 'expenseType', operator: 'eq', value: '差旅报销' },
          {
            combinator: 'or',
            rules: [
              { field: 'amount', operator: 'gt', value: 5000 },
              { field: 'isUrgent', operator: 'eq', value: 'true' },
            ],
          },
        ],
      }}
    />
  ),
};
