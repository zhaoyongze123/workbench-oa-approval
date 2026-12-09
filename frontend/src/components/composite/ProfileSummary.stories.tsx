import type { Meta, StoryObj } from '@storybook/react';
import { ProfileSummary } from './ProfileSummary';

const meta = {
  title: 'Workbench/个人中心/平台资料',
  component: ProfileSummary,
  args: {
    displayName: '林知夏',
    email: 'lin.zhixia@example.com',
    active: true,
  },
} satisfies Meta<typeof ProfileSummary>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const MissingEmail: Story = {
  args: { email: '' },
};
