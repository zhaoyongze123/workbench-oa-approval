import type { Meta, StoryObj } from '@storybook/react-vite';
import { Search, X, PanelLeft } from 'lucide-react';
import { Button } from './button';
import { Hint } from './tooltip';

const meta: Meta<typeof Hint> = { title: 'UI/Tooltip', component: Hint };
export default meta;
type Story = StoryObj<typeof Hint>;

export const States: Story = { render: () => (
  <div className="flex flex-wrap items-center gap-3 p-8">
    <Button size="icon" variant="ghost" aria-label="搜索"><Search /></Button>
    <Button size="icon" variant="outline" aria-label="关闭"><X /></Button>
    <Button size="sm" variant="outline" tooltip="快速跳转（Ctrl / Cmd + K）">快速跳转</Button>
    <Hint label="折叠导航" side="right"><button type="button" aria-label="折叠导航" className="rounded-md border p-2 focus-visible:ring-2 focus-visible:ring-ring"><PanelLeft className="size-4" /></button></Hint>
    <div className="space-y-1"><Button size="icon" disabled aria-label="不可用"><X /></Button><p className="text-xs text-muted-foreground">当前没有可关闭的项目</p></div>
  </div>
) };
