import type { ComponentProps } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { FilePreviewWorkspace } from './FilePreviewWorkspace';

const meta: Meta<typeof FilePreviewWorkspace> = {
  title: 'Files/FilePreviewWorkspace',
  component: FilePreviewWorkspace,
  parameters: { layout: 'fullscreen' },
  args: {
    name: '🧪公开样本-审批附件.docx',
    metadata: (
      <>
        <span>Word</span>
        <span>42 KB</span>
        <span>版式阅读</span>
      </>
    ),
    toolbar: (
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm">
          缩小
        </Button>
        <span aria-label="当前缩放">100%</span>
        <Button variant="outline" size="sm">
          适合宽度
        </Button>
        <span>分段 1 / 3</span>
        <Button variant="outline" size="sm">
          下一分段
        </Button>
      </div>
    ),
    children: (
      <article className="mx-auto max-w-3xl space-y-4 rounded bg-background p-8 shadow-sm">
        <h1 className="text-2xl font-semibold">DOCX 版式阅读验收样本</h1>
        <h2 className="text-lg font-medium">标题层级、表格与图片</h2>
        <p>
          此 Storybook
          内容用于人工检查预览容器的滚动、缩放工具和错误状态。它不请求真实附件，也不证明服务端
          ACL。
        </p>
        <div className="h-48 rounded border bg-muted/40" aria-label="图片预览占位" />
        <p>PREVIEW_STORY_END</p>
      </article>
    ),
    footer: <span>版式阅读保留可还原的原稿样式，复杂排版以下载原件为准。</span>,
  },
};

export default meta;
type Story = StoryObj<typeof FilePreviewWorkspace>;

function WorkspaceStory({
  children,
  ...props
}: ComponentProps<typeof FilePreviewWorkspace>) {
  return (
    <Dialog open>
      <FilePreviewWorkspace {...props}>{children}</FilePreviewWorkspace>
    </Dialog>
  );
}

export const Ready: Story = {
  render: (args) => <WorkspaceStory {...args} />,
};

export const Loading: Story = {
  render: (args) => (
    <WorkspaceStory {...args}>
      <div role="status" className="flex min-h-40 items-center justify-center">
        正在加载预览...
      </div>
    </WorkspaceStory>
  ),
};

export const ForbiddenWithRetry: Story = {
  render: (args) => (
    <WorkspaceStory {...args}>
      <div
        role="alert"
        className="flex min-h-40 flex-col items-center justify-center gap-3"
      >
        <p>没有权限查看此附件</p>
        <Button variant="outline">重新加载</Button>
        <p className="text-xs text-muted-foreground">
          这是手动受控的界面状态样例，不模拟也不证明真实附件权限。
        </p>
      </div>
    </WorkspaceStory>
  ),
};

export const DamagedDocument: Story = {
  render: (args) => (
    <WorkspaceStory {...args}>
      <div
        role="alert"
        className="flex min-h-40 flex-col items-center justify-center gap-3"
      >
        <p>文件无法解析，可能已损坏，请下载原件查看</p>
        <Button variant="outline">重新加载</Button>
      </div>
    </WorkspaceStory>
  ),
};
