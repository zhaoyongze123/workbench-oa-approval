import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormDialog } from './FormDialog';

const meta: Meta<typeof FormDialog> = {
  title: 'Composite/FormDialog',
  component: FormDialog,
};

export default meta;
type Story = StoryObj<typeof FormDialog>;

function InteractiveDialog({
  submitting = false,
  submitVariant = 'default' as 'default' | 'destructive',
}: {
  submitting?: boolean;
  submitVariant?: 'default' | 'destructive';
}) {
  const [open, setOpen] = useState(true);
  const [name, setName] = useState('财务复核组');
  return (
    <div className="p-4">
      <Button size="sm" onClick={() => setOpen(true)}>
        打开弹窗
      </Button>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title="新建用户组"
        description="用于批量配置审批人与模板可见发起范围。"
        submitLabel={submitVariant === 'destructive' ? '确认停用' : '保存用户组'}
        submitVariant={submitVariant}
        submitting={submitting}
        onSubmit={() => setOpen(false)}
      >
        <div className="space-y-3 text-sm">
          <div className="space-y-1.5">
            <label className="text-xs font-medium">用户组名称</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">说明</label>
            <Input placeholder="可选用途说明" />
          </div>
        </div>
      </FormDialog>
    </div>
  );
}

export const Default: Story = {
  render: () => <InteractiveDialog />,
};

export const Submitting: Story = {
  render: () => <InteractiveDialog submitting />,
};

export const Destructive: Story = {
  render: () => <InteractiveDialog submitVariant="destructive" />,
};
