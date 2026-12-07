import { useContext, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useClientContext, type FlowNodeEntity } from '@flowgram.ai/fixed-layout-editor';
import { GitBranch, GitFork, Mail, Plus, UserCheck, Wrench } from 'lucide-react';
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

  return (
    <div className="relative flex items-center justify-center">
      <button
        ref={btnRef}
        type="button"
        data-testid={`adder-${from.id}`}
        aria-label="添加流程节点"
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
        className="flex h-6 w-6 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-xs transition-colors hover:border-primary hover:text-foreground"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>

      {menuPos &&
        createPortal(
          <div
            style={{ top: menuPos.top, left: menuPos.left }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 flex w-36 flex-col gap-1 rounded-md border bg-card p-1.5 text-xs shadow-md"
          >
            <button
              type="button"
              className="flex items-center gap-1.5 rounded px-2 py-1.5 text-left hover:bg-muted"
              onClick={() => insert('approval')}
            >
              <UserCheck className="h-3.5 w-3.5 text-primary" />
              审批人
            </button>
            <button
              type="button"
              className="flex items-center gap-1.5 rounded px-2 py-1.5 text-left hover:bg-muted"
              onClick={() => insert('handling')}
            >
              <Wrench className="h-3.5 w-3.5 text-primary" />
              办理人
            </button>
            <button
              type="button"
              className="flex items-center gap-1.5 rounded px-2 py-1.5 text-left hover:bg-muted"
              onClick={() => insert('cc')}
            >
              <Mail className="h-3.5 w-3.5 text-primary" />
              抄送人
            </button>
            <button
              type="button"
              className="flex items-center gap-1.5 rounded px-2 py-1.5 text-left hover:bg-muted"
              onClick={() => insert('condition_split')}
            >
              <GitBranch className="h-3.5 w-3.5 text-primary" />
              条件分支
            </button>
            <button
              type="button"
              className="flex items-center gap-1.5 rounded px-2 py-1.5 text-left hover:bg-muted"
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
