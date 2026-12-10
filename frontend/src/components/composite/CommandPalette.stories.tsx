import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { CommandPalette } from './CommandPalette';

const meta: Meta<typeof CommandPalette> = {
  title: 'Composite/CommandPalette',
  component: CommandPalette,
};
export default meta;
type Story = StoryObj<typeof CommandPalette>;

function Demo() {
  const [destination, setDestination] = useState('/');
  return (
    <div className="flex min-h-24 items-center gap-4 rounded-md border bg-background p-4">
      <CommandPalette items={[{ to: '/', label: '审批工作台' }, { to: '/new', label: '发起审批' }, { to: '/me', label: '个人中心' }]} onNavigate={setDestination} />
      <span role="status" className="text-sm text-muted-foreground">当前目标：{destination}</span>
    </div>
  );
}
export const KeyboardAndSearch: Story = { render: () => <Demo /> };
