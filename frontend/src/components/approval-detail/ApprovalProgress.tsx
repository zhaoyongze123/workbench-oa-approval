import {
  ArrowRightLeft,
  Ban,
  Bell,
  Check,
  CircleDot,
  CornerUpLeft,
  Send,
  SkipForward,
  Users,
  X,
} from 'lucide-react';
import { m } from 'motion/react';
import type { AuditLog, ApprovalTask, InstanceDetail, PreviewFlowStage } from '@/lib/api';
import { MOTION_DURATION, MOTION_EASE, getStaggerDelay } from '@/lib/motion';

interface ApprovalProgressProps {
  detail: InstanceDetail;
  resolveUserName: (id: string) => string;
  stageTitleMap: Map<string, string>;
}

type ProgressEvent =
  | { kind: 'started'; at: string; order: number; actorId: string }
  | {
      kind: 'ended';
      at: string;
      order: number;
      status: 'approved' | 'rejected' | 'withdrawn';
    }
  | { kind: 'task'; at: string; order: number; task: ApprovalTask }
  | { kind: 'audit'; at: string; order: number; log: AuditLog }
  | { kind: 'upcoming'; at: ''; order: number; stage: PreviewFlowStage }
  | { kind: 'forecast_end'; at: ''; order: number };

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

function stageTitle(stageId: unknown, stageTitleMap: Map<string, string>) {
  if (typeof stageId !== 'string') return '审批环节';
  return stageTitleMap.get(stageId) ?? '审批环节';
}

function payloadOf(log: AuditLog): Record<string, unknown> {
  return log.payload && typeof log.payload === 'object' ? log.payload : {};
}

function taskState(task: ApprovalTask): string {
  switch (task.status) {
    case 'pending':
      return task.taskType === 'handling' ? '待办理' : '待审批';
    case 'approved':
      return task.taskType === 'handling' ? '办理已完成' : '已同意';
    case 'rejected':
      return task.taskType === 'handling' ? '办理已拒绝' : '已拒绝';
    case 'returned':
      return '已退回';
    case 'transferred':
      return '已转交';
    case 'canceled':
      return '已取消';
    default:
      return task.taskType === 'handling' ? '办理状态已更新' : '审批状态已更新';
  }
}

function taskIcon(task: ApprovalTask) {
  if (task.status === 'rejected') return X;
  if (task.status === 'returned') return CornerUpLeft;
  if (task.status === 'transferred') return ArrowRightLeft;
  if (task.status === 'canceled') return Ban;
  if (task.status === 'approved') return Check;
  return CircleDot;
}

function auditTitle(
  log: AuditLog,
  stageTitleMap: Map<string, string>,
  resolveUserName: (id: string) => string,
) {
  const payload = payloadOf(log);
  switch (log.action) {
    case 'task_transferred':
      return typeof payload.targetUserId === 'string'
        ? `任务已转交给 ${resolveUserName(payload.targetUserId)}`
        : '任务已转交';
    case 'task_returned':
      return `任务已退回至「${stageTitle(payload.targetStageId, stageTitleMap)}」`;
    case 'instance_withdrawn':
      return '申请人已撤回';
    case 'cc_sent':
      return '已发送抄送';
    case 'stage_auto_passed': {
      const reason = payload.reason;
      const reasonText =
        reason === 'empty_approver_auto_pass'
          ? '未配置审批人，系统自动通过'
          : reason === 'duplicate_approver_auto_pass'
            ? '审批人已在前序环节处理，系统自动通过'
            : '系统自动通过';
      return `「${stageTitle(payload.stageId, stageTitleMap)}」${reasonText}`;
    }
    case 'instance_reminded':
      return '已提醒待办处理人';
    default:
      return null;
  }
}

function auditIcon(action: string) {
  switch (action) {
    case 'task_transferred':
      return ArrowRightLeft;
    case 'task_returned':
      return CornerUpLeft;
    case 'instance_withdrawn':
      return Ban;
    case 'cc_sent':
      return Users;
    case 'stage_auto_passed':
      return SkipForward;
    case 'instance_reminded':
      return Bell;
    default:
      return CircleDot;
  }
}

function eventDescription(
  event: ProgressEvent,
  resolveUserName: (id: string) => string,
  stageTitleMap: Map<string, string>,
) {
  if (event.kind === 'started') {
    const name = resolveUserName(event.actorId);
    return (
      <div className="space-y-1">
        <p className="font-medium text-foreground">发起申请</p>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-foreground">
            {name.slice(0, 1) || '？'}
          </span>
          <span>{name}</span>
        </div>
      </div>
    );
  }
  if (event.kind === 'ended') {
    const title =
      event.status === 'approved'
        ? '审批已通过，流程结束'
        : event.status === 'rejected'
          ? '审批已拒绝，流程结束'
          : '申请已撤回，流程结束';
    return <span className="font-medium">{title}</span>;
  }
  if (event.kind === 'upcoming' || event.kind === 'forecast_end') return null;

  if (event.kind === 'task') {
    const task = event.task;
    const name = resolveUserName(task.assigneeId);
    return (
      <div className="space-y-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span className="font-medium text-foreground">
            {stageTitle(task.stageId, stageTitleMap)}
          </span>
          <span className="text-xs text-muted-foreground">{taskState(task)}</span>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-foreground">
            {name.slice(0, 1) || '？'}
          </span>
          <span>{name}</span>
        </div>
        {task.transferredFrom && (
          <p className="break-words text-xs text-muted-foreground">
            由 {resolveUserName(task.transferredFrom)} 转交
          </p>
        )}
        {task.comment && (
          <p className="whitespace-pre-wrap break-words text-foreground/80">
            意见：{task.comment}
          </p>
        )}
        {task.handledAt && task.handledAt !== event.at && (
          <p className="text-xs text-muted-foreground">
            办理时间：{formatTime(task.handledAt)}
          </p>
        )}
      </div>
    );
  }

  const { log } = event;
  const payload = payloadOf(log);
  const title = auditTitle(log, stageTitleMap, resolveUserName);
  if (!title) return null;
  const actor = resolveUserName(log.actorId);

  if (log.action === 'cc_sent') {
    const recipients = Array.isArray(payload.recipients)
      ? payload.recipients.filter((id): id is string => typeof id === 'string')
      : [];
    return (
      <div className="space-y-1">
        <p className="font-medium text-foreground">{title}</p>
        <p className="text-muted-foreground">
          抄送环节：{stageTitle(payload.ccNodeId, stageTitleMap)}
        </p>
        <p className="text-muted-foreground">
          {recipients.length > 0
            ? recipients.map(resolveUserName).join('、')
            : '无接收人'}
        </p>
        <p className="text-xs text-muted-foreground">由 {actor} 发出</p>
      </div>
    );
  }

  const comment =
    log.action === 'task_transferred' || log.action === 'task_returned'
      ? null
      : typeof payload.comment === 'string'
        ? payload.comment
        : null;
  return (
    <div className="space-y-1">
      <p className="font-medium text-foreground">{title}</p>
      {comment && (
        <p className="whitespace-pre-wrap break-words text-foreground/80">
          意见：{comment}
        </p>
      )}
      <p className="text-xs text-muted-foreground">由 {actor} 操作</p>
    </div>
  );
}

function eventIcon(event: ProgressEvent) {
  if (event.kind === 'started') return Send;
  if (event.kind === 'forecast_end') return CircleDot;
  if (event.kind === 'ended') {
    return event.status === 'approved' ? Check : event.status === 'rejected' ? X : Ban;
  }
  if (event.kind === 'task') return taskIcon(event.task);
  if (event.kind === 'upcoming') return CircleDot;
  return auditIcon(event.log.action);
}

export function ApprovalProgress({
  detail,
  resolveUserName,
  stageTitleMap,
}: ApprovalProgressProps) {
  const events: ProgressEvent[] = [
    {
      kind: 'started',
      at: detail.instance.createdAt,
      order: 0,
      actorId: detail.instance.requesterId,
    },
    ...detail.tasks.map((task, index): ProgressEvent => ({
      kind: 'task',
      at: task.handledAt ?? task.createdAt,
      order: index,
      task,
    })),
    ...detail.auditLogs
      .filter(
        (log) => log.action !== 'instance_created' && log.action !== 'instance_withdrawn',
      )
      .map((log, index): ProgressEvent => ({
        kind: 'audit',
        at: log.createdAt,
        order: index,
        log,
      })),
  ];
  if (detail.instance.status !== 'pending') {
    events.push({
      kind: 'ended',
      // 评论只新增 comment/audit 记录，不更新 instance.updatedAt，因此该值仍是终态更新时间。
      at: detail.instance.updatedAt,
      order: 0,
      status: detail.instance.status,
    });
  }

  // 已处理任务按办理时间排序；同一时间戳按发起、已处理任务、审计动作、新待办、结束状态排列。
  // 同阶段保留 API 返回的顺序，确保退回后创建的任务仍是独立轮次。
  events.sort((a, b) => {
    const timeDelta = new Date(a.at).getTime() - new Date(b.at).getTime();
    if (!Number.isNaN(timeDelta) && timeDelta !== 0) return timeDelta;
    const phase = (event: ProgressEvent) => {
      if (event.kind === 'started') return 0;
      if (event.kind === 'task') return event.task.status === 'pending' ? 3 : 1;
      if (event.kind === 'audit') return 2;
      if (event.kind === 'ended') return 4;
      return 5;
    };
    return phase(a) - phase(b) || a.order - b.order;
  });

  if (detail.instance.status === 'pending') {
    const upcomingStages = detail.upcomingStages ?? [];
    for (const [index, stage] of upcomingStages.entries()) {
      events.push({ kind: 'upcoming', at: '', order: events.length + index, stage });
    }
    events.push({ kind: 'forecast_end', at: '', order: events.length });
  }

  return (
    <section id="approval-progress" tabIndex={-1} className="space-y-4 outline-none">
      <h3 className="text-sm font-semibold">审批进度</h3>
      <ol className="relative space-y-4 border-l border-border pl-5">
        {events.map((event, eventIndex) => {
          const key =
            event.kind === 'task'
              ? `task-${event.task.id}`
              : event.kind === 'audit'
                ? `audit-${event.log.id}`
                : event.kind === 'upcoming'
                  ? `upcoming-${event.stage.id}-${event.order}`
                  : event.kind === 'forecast_end'
                    ? 'forecast-end'
                    : event.kind === 'started'
                      ? 'started'
                      : 'ended';
          const Icon = eventIcon(event);
          const upcoming = event.kind === 'upcoming' || event.kind === 'forecast_end';
          const itemTransition = {
            duration: MOTION_DURATION.fast,
            delay: getStaggerDelay(eventIndex, 24, 140),
            ease: MOTION_EASE.outExpo,
          };

          if (upcoming) {
            if (event.kind === 'forecast_end') {
              return (
                <m.li
                  key={key}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={itemTransition}
                  className="relative break-words text-sm text-muted-foreground"
                >
                  <span className="absolute -left-[1.55rem] top-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-dashed border-muted-foreground/50 bg-background">
                    <CircleDot className="h-3 w-3" aria-hidden="true" />
                  </span>
                  <p className="font-medium">审批结束 · 待流转</p>
                  <p>预测节点，尚未完成</p>
                </m.li>
              );
            }
            const stage = event.stage;
            const assignees = stage.assigneeIds.length
              ? stage.assigneeIds.map(resolveUserName).join('、')
              : stage.unresolved
                ? '待定'
                : '未匹配';
            return (
              <m.li
                key={key}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={itemTransition}
                data-testid={`upcoming-stage-${stage.id}`}
                className="relative break-words text-sm text-muted-foreground"
              >
                <span className="absolute -left-[1.55rem] top-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-dashed border-muted-foreground/50 bg-background">
                  <CircleDot className="h-3 w-3" aria-hidden="true" />
                </span>
                <p className="font-medium">{stage.name} · 待流转</p>
                <p>
                  {stage.kind === 'cc' ? '预计抄送' : '预计处理人'}：{assignees}
                </p>
              </m.li>
            );
          }

          const desc = eventDescription(event, resolveUserName, stageTitleMap);
          if (!desc) return null;
          const destructive =
            (event.kind === 'task' &&
              (event.task.status === 'rejected' || event.task.status === 'returned')) ||
            (event.kind === 'audit' && event.log.action === 'task_returned') ||
            (event.kind === 'ended' && event.status !== 'approved');
          return (
            <m.li
              key={key}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={itemTransition}
              className="relative min-w-0 text-sm"
            >
              <span
                className={`absolute -left-[1.55rem] top-0.5 flex h-5 w-5 items-center justify-center rounded-full border bg-background ${destructive ? 'border-destructive text-destructive' : 'border-border text-muted-foreground'}`}
              >
                <Icon className="h-3 w-3" aria-hidden="true" />
              </span>
              {desc}
              <time
                dateTime={event.at}
                className="mt-1 block text-xs text-muted-foreground"
              >
                {formatTime(event.at)}
              </time>
            </m.li>
          );
        })}
      </ol>
    </section>
  );
}
