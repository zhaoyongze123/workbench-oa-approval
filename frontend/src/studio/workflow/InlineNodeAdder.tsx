import { useContext, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useClientContext, type FlowNodeEntity } from '@flowgram.ai/fixed-layout-editor';
import { GitBranch, GitFork, Mail, Plus, UserCheck, Wrench } from 'lucide-react';
import { cn } from '@/lib/utils';
import { WorkflowStudioContext } from './workflow-context';

export function InlineNodeAdder({ from }: { from: FlowNodeEntity }) {
  const ctx = useClientContext();
  const { onChanged } = useContext(WorkflowStudioContext);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(
    null,
  );
  const btnRef = useRef<HTMLButtonElement | null>(null);

  const insert = (
    kind:
      | 'approval'
      | 'handling'
      | 'cc'
      | 'condition_split'
      | 'parallel_split',
  ) => {
    const id = `${kind}_${Date.now()}`;
    if (kind === 'condition_split') {
      ctx.operation.addFromNode(from, {
        id,
        type: 'condition_split',
        data: { title: '条件分支' },
        blocks: [
          {
            id: `${id}_b1`,
            type: 'condition_branch',
            data: { title: '条件 1', conditionFeel: 'form.amount >= 5000' },
            blocks: [],
          },
          {
            id: `${id}_b2`,
            type: 'condition_branch',
            data: { title: '默认分支' },
            blocks: [],
          },
        ],
      });
    } else if (kind === 'parallel_split') {
      ctx.operation.addFromNode(from, {
        id,
        type: 'parallel_split',
        data: { title: '并行分支' },
        blocks: [
          {
            id: `${id}_p1`,
            type: 'parallel_branch',
            data: { title: '并行分支 1' },
            blocks: [],
          },
          {
            id: `${id}_p2`,
            type: 'parallel_branch',
            data: { title: '并行分支 2' },
            blocks: [],
          },
        ],
      });
    } else {
      const defaultTitle =
        kind === 'cc'
          ? '抄送人'
          : kind === 'handling'
            ? '办理人'
            : '审批人';
      ctx.operation.addFromNode(from, {
        id,
        type: kind,
        data: {
          title: defaultTitle,
          assigneeType: 'manager',
          mode: 'any',
          emptyApproverPolicy: 'admin',
        },
      });
    }
    setMenuPos(null);
    onChanged();
  };

  const isOpen = Boolean(menuPos);

  return (
    <div className="relative flex items-center justify-center">
      <button
        ref={btnRef}
        type="button"
        data-testid={`adder-${from.id}`}
        aria-label="添加流程节点"
        aria-expanded={isOpen}
        onClick={(e) => {
          e.stopPropagation();
          if (menuPos) {
            setMenuPos(null);
            return;
          }
          const rect = btnRef.current?.getBoundingClientRect();
          setMenuPos(
            rect
              ? { top: rect.bottom + 4, left: rect.left - 56 }
              : { top: 200, left: 200 },
          );
        }}
        className={cn(
          'flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border bg-background text-muted-foreground shadow-xs transition-[color,border-color,background-color,transform] duration-150 ease-[var(--ease-out-expo)] hover:scale-105 hover:border-primary hover:text-foreground active:scale-90',
          isOpen && 'border-primary bg-primary text-primary-foreground hover:text-primary-foreground',
        )}
      >
        <Plus
          className={cn(
            'h-3.5 w-3.5 transition-transform duration-200 ease-[var(--ease-out-expo)]',
            isOpen && 'rotate-45',
          )}
        />
      </button>

      {menuPos &&
        createPortal(
          <div
            data-state="open"
            data-side="bottom"
            style={{ top: menuPos.top, left: menuPos.left }}
            onClick={(e) => e.stopPropagation()}
            className="oa-motion-popover fixed z-50 flex w-36 flex-col gap-0.5 rounded-md border bg-popover p-1.5 text-xs text-popover-foreground ring-1 ring-border/60 shadow-lg"
          >
            <button
              type="button"
              className="flex cursor-pointer items-center gap-1.5 rounded px-2 py-1.5 text-left transition-colors duration-150 hover:bg-accent active:scale-[0.98]"
              onClick={() => insert('approval')}
            >
              <UserCheck className="h-3.5 w-3.5 text-primary" />
              审批人
            </button>
            <button
              type="button"
              className="flex cursor-pointer items-center gap-1.5 rounded px-2 py-1.5 text-left transition-colors duration-150 hover:bg-accent active:scale-[0.98]"
              onClick={() => insert('handling')}
            >
              <Wrench className="h-3.5 w-3.5 text-primary" />
              办理人
            </button>
            <button
              type="button"
              className="flex cursor-pointer items-center gap-1.5 rounded px-2 py-1.5 text-left transition-colors duration-150 hover:bg-accent active:scale-[0.98]"
              onClick={() => insert('cc')}
            >
              <Mail className="h-3.5 w-3.5 text-primary" />
              抄送人
            </button>
            <button
              type="button"
              className="flex cursor-pointer items-center gap-1.5 rounded px-2 py-1.5 text-left transition-colors duration-150 hover:bg-accent active:scale-[0.98]"
              onClick={() => insert('condition_split')}
            >
              <GitBranch className="h-3.5 w-3.5 text-primary" />
              条件分支
            </button>
            <button
              type="button"
              className="flex cursor-pointer items-center gap-1.5 rounded px-2 py-1.5 text-left transition-colors duration-150 hover:bg-accent active:scale-[0.98]"
              onClick={() => insert('parallel_split')}
            >
              <GitFork className="h-3.5 w-3.5 text-primary" />
              并行分支
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
