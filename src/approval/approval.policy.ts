import { ForbiddenException, Injectable } from '@nestjs/common';

export interface PolicyTask {
  assigneeId: string;
  status: string;
}

export interface PolicyInstance {
  requesterId: string;
}

@Injectable()
export class ApprovalAccessPolicy {
  canViewInstance(
    actorUserId: string,
    instance: PolicyInstance,
    tasks: PolicyTask[],
    isCcRecipient = false,
  ): boolean {
    if (instance.requesterId === actorUserId) return true;
    if (isCcRecipient) return true;
    return tasks.some((t) => t.assigneeId === actorUserId);
  }

  assertCanViewInstance(
    actorUserId: string,
    instance: PolicyInstance,
    tasks: PolicyTask[],
    isCcRecipient = false,
  ): void {
    if (!this.canViewInstance(actorUserId, instance, tasks, isCcRecipient)) {
      throw new ForbiddenException('无权查看该审批实例');
    }
  }

  canActOnTask(actorUserId: string, task: PolicyTask): boolean {
    return task.status === 'pending' && task.assigneeId === actorUserId;
  }

  assertCanActOnTask(actorUserId: string, task: PolicyTask): void {
    if (task.assigneeId !== actorUserId) {
      throw new ForbiddenException('仅当前待办处理人可执行该操作');
    }
    if (task.status !== 'pending') {
      throw new ForbiddenException('该审批任务已处理或已取消');
    }
  }

  assertCanManageTemplate(actorRole: string): void {
    if (actorRole !== 'admin') {
      throw new ForbiddenException('仅管理员可管理审批模板');
    }
  }
}
