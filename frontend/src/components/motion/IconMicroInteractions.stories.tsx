import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ArrowLeft, ArrowRight, Copy, Download, Heart, Plus, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const meta = { title: 'Motion/IconMicroInteractions', component: Button } satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj<typeof meta>;

function InteractionDemo() {
  const [favorite, setFavorite] = useState(false);
  const [checked, setChecked] = useState(false);
  return (
    <div className="flex max-w-lg flex-col gap-4 rounded-lg border bg-card p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline"><ArrowLeft data-oa-icon-motion="back" size={16} />返回</Button>
        <Button variant="outline">下一步<ArrowRight data-oa-icon-motion="forward" size={16} /></Button>
        <Button variant="ghost" size="icon" aria-label="复制"><Copy data-oa-icon-motion="copy" size={16} /></Button>
        <Button variant="ghost" size="icon" aria-label="下载"><Download data-oa-icon-motion="down" size={16} /></Button>
        <Button variant="ghost" size="icon" aria-label="新增"><Plus data-oa-icon-motion="add" size={16} /></Button>
        <Button variant="ghost" size="icon" aria-label="关闭"><X data-oa-icon-motion="close" size={16} /></Button>
        <Button variant="ghost" size="icon" aria-label="收藏" aria-pressed={favorite} onClick={() => setFavorite(v => !v)}>
          <Heart data-oa-icon-motion="favorite" size={16} className={favorite ? 'fill-current' : undefined} />
        </Button>
        <Button variant="ghost" size="icon" aria-label="禁用刷新" disabled><RefreshCw data-oa-icon-motion="refresh" size={16} /></Button>
        <Button variant="outline" disabled aria-busy="true"><RefreshCw size={16} className="motion-safe:animate-spin" />加载中</Button>
      </div>
      <div className="flex items-center gap-2">
        <Checkbox id="micro-check" checked={checked} onCheckedChange={setChecked} />
        <label htmlFor="micro-check">选中</label>
      </div>
      <Select defaultValue="a">
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="a">选项 A</SelectItem><SelectItem value="b">选项 B</SelectItem></SelectContent>
      </Select>
    </div>
  );
}
export const Interactive: Story = { render: () => <InteractionDemo /> };
