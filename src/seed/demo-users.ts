import type { UserService } from '../workbench/user.service.js';

type DemoUserInput = Parameters<UserService['upsertLocalUser']>[0];

/** Reuse an existing demo identity unchanged so startup never resets operator edits. */
export function ensureDemoUser(users: UserService, input: DemoUserInput) {
  return users.getByWorkbenchId(input.workbenchUserId) ?? users.upsertLocalUser(input);
}
