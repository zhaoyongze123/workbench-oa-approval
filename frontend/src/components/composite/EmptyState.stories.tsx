import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '@/components/ui/button';
import { AccessDeniedState } from './AccessDeniedState';
import { EmptyState } from './EmptyState';

const meta: Meta<typeof EmptyState> = {
  title: 'Composite/EmptyState',
  component: EmptyState,
};

export default meta;
type Story = StoryObj<typeof EmptyState>;

export const Default: Story = {
  render: () => (
    <div className="w-[480px] rounded-lg border bg-card">
      <EmptyState
        title="暂无待你审批的任务"
        description="你可以发起新的审批申请，或切换到「全部可见」查看历史记录。"
        action={<Button size="sm">去发起审批</Button>}
      />
    </div>
  ),
};

export const AccessDenied: Story = {
  render: () => (
    <div className="w-[540px]">
      <AccessDeniedState onBack={() => {}} />
    </div>
  ),
};
