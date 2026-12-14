import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Moon, Sun } from 'lucide-react';
import {
  ANIMATED_ICON_CATALOG,
  CopyButton,
  HeartAnimatedIcon,
  IconMotionProvider,
  MorphIcon,
  SaveAnimatedIcon,
  ShieldCheckAnimatedIcon,
  StatefulButton,
  useIconMotionHost,
  type AnimatedIconCatalogEntry,
} from '@/components/motion';
import { Button } from '@/components/ui/button';

const meta = {
  title: 'Motion/IconMicroInteractions',
  component: StatefulButton,
} satisfies Meta<typeof StatefulButton>;

export default meta;
type Story = StoryObj<typeof meta>;

function IconCatalogCard({ entry }: { entry: AnimatedIconCatalogEntry }) {
  const { signal, handlers } = useIconMotionHost<HTMLButtonElement>();
  const Icon = entry.Icon;

  return (
    <IconMotionProvider value={signal}>
      <button
        type="button"
        {...handlers}
        className="flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-card p-3 text-left transition-[border-color,background-color,box-shadow] duration-[var(--motion-fast)] hover:border-foreground/25 hover:bg-accent/40 hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border/70 bg-background text-foreground">
          <Icon className="h-4 w-4" />
        </span>
        <span className="min-w-0 space-y-0.5">
          <span className="block truncate text-xs font-medium text-foreground">
            {entry.label}
          </span>
          <span className="block text-[11px] leading-snug text-muted-foreground">
            {entry.metaphor}
          </span>
        </span>
      </button>
    </IconMotionProvider>
  );
}

function SemanticIconGalleryDemo() {
  const [favorite, setFavorite] = useState(false);
  const [isDarkIcon, setIsDarkIcon] = useState(false);

  const navIcons = ANIMATED_ICON_CATALOG.filter((e) => e.category === 'navigation');
  const actionIcons = ANIMATED_ICON_CATALOG.filter((e) => e.category === 'action');

  return (
    <div className="max-w-4xl space-y-6 p-4">
      <section className="space-y-3 rounded-xl border bg-card p-5">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-foreground">
            就地状态反馈（StatefulButton &amp; CopyButton &amp; MorphIcon）
          </h3>
          <p className="text-xs text-muted-foreground">
            点击下方按钮体验光学模糊切换（Blur-fade）+ 一笔画绿色对勾（CheckDrawIcon）+ 自动复位。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <CopyButton
            value='{"template": "expense_reimbursement", "version": 3}'
            label="复制 Schema"
            copiedLabel="已复制"
            variant="outline"
            size="sm"
          />
          <StatefulButton
            variant="outline"
            size="sm"
            idleIcon={<ShieldCheckAnimatedIcon className="h-3.5 w-3.5" />}
            idleLabel="校验配置"
            successLabel="校验通过"
            onAction={() => true}
          />
          <StatefulButton
            size="sm"
            idleIcon={<SaveAnimatedIcon className="h-3.5 w-3.5" />}
            idleLabel="保存草稿（异步）"
            loadingLabel="保存中…"
            successLabel="草稿已保存"
            onAction={async () => {
              await new Promise((r) => setTimeout(r, 550));
              return true;
            }}
          />
          <StatefulButton
            variant="outline"
            size="sm"
            idleIcon={<SaveAnimatedIcon className="h-3.5 w-3.5" />}
            idleLabel="模拟保存失败"
            loadingLabel="保存中…"
            errorLabel="保存失败"
            onAction={async () => {
              await new Promise((r) => setTimeout(r, 400));
              return false;
            }}
          />
          <Button
            variant="ghost"
            size="icon"
            aria-label="收藏切换"
            aria-pressed={favorite}
            onClick={() => setFavorite((v) => !v)}
          >
            <HeartAnimatedIcon
              filled={favorite}
              className={favorite ? 'h-4 w-4 text-primary' : 'h-4 w-4'}
            />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="日夜图标切换"
            onClick={() => setIsDarkIcon((v) => !v)}
          >
            <MorphIcon iconKey={isDarkIcon ? 'sun' : 'moon'}>
              {isDarkIcon ? (
                <Sun data-oa-icon-static="true" className="h-4 w-4" />
              ) : (
                <Moon data-oa-icon-static="true" className="h-4 w-4" />
              )}
            </MorphIcon>
          </Button>
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          导航语义路径图标（悬停卡片触发）
        </h3>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {navIcons.map((entry) => (
            <IconCatalogCard key={entry.id} entry={entry} />
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          操作语义路径图标（悬停卡片触发）
        </h3>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {actionIcons.map((entry) => (
            <IconCatalogCard key={entry.id} entry={entry} />
          ))}
        </div>
      </section>
    </div>
  );
}

export const Interactive: Story = {
  render: () => <SemanticIconGalleryDemo />,
};
