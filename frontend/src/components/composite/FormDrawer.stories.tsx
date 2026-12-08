import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormDrawer } from './FormDrawer';

const meta: Meta<typeof FormDrawer> = {
  title: 'Composite/FormDrawer',
  component: FormDrawer,
};

export default meta;
type Story = StoryObj<typeof FormDrawer>;

function InteractiveDrawer({ withFooter = true }: { withFooter?: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="p-4">
      <Button size="sm" onClick={() => setOpen(true)}>
        打开抽屉
      </Button>
      <FormDrawer
        open={open}
        onOpenChange={setOpen}
        title="审批详情配置"
        subtitle="展示固定头部、独立滚动内容区与吸底操作栏"
        onSubmit={withFooter ? () => setOpen(false) : undefined}
      >
        <div className="space-y-4 text-sm">
          <div className="space-y-1.5">
            <label className="text-xs font-medium">节点名称</label>
            <Input defaultValue="财务终审" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">审批说明</label>
            <Input defaultValue="金额大于 5000 元需财务复核" />
          </div>
        </div>
      </FormDrawer>
    </div>
  );
}

export const WithStickyFooter: Story = {
  render: () => <InteractiveDrawer withFooter />,
};

export const ReadOnly: Story = {
  render: () => <InteractiveDrawer withFooter={false} />,
};
