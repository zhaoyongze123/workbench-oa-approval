import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { MemberGroupPicker } from './MemberGroupPicker';

const meta: Meta<typeof MemberGroupPicker> = {
  title: 'Composite/MemberGroupPicker',
  component: MemberGroupPicker,
};

export default meta;
type Story = StoryObj<typeof MemberGroupPicker>;

const SAMPLE_USERS = [
  { id: 'u_admin', displayName: '系统管理员', email: 'admin@oa.local' },
  { id: 'u_req', displayName: '李四（员工）', email: 'lisi@oa.local' },
  { id: 'u_mgr', displayName: '张伟（主管）', email: 'zhangwei@oa.local' },
  { id: 'u_fin', displayName: '王芳（财务）', email: 'wangfang@oa.local' },
];

const SAMPLE_GROUPS = [
  { id: 'g_fin', name: '财务复核组', memberCount: 2 },
  { id: 'g_hr', name: '人事行政组', memberCount: 3 },
];

function PickerDemo({
  initialUsers = [],
  initialGroups = [],
  groups = SAMPLE_GROUPS,
  mode = 'users-and-groups' as 'users-only' | 'users-and-groups',
}: {
  initialUsers?: string[];
  initialGroups?: string[];
  groups?: typeof SAMPLE_GROUPS;
  mode?: 'users-only' | 'users-and-groups';
}) {
  const [userIds, setUserIds] = useState<string[]>(initialUsers);
  const [groupIds, setGroupIds] = useState<string[]>(initialGroups);
  return (
    <div className="w-[440px] rounded-lg border bg-card p-4">
      <MemberGroupPicker
        users={SAMPLE_USERS}
        groups={groups}
        selectedUserIds={userIds}
        selectedGroupIds={groupIds}
        onChangeUsers={setUserIds}
        onChangeGroups={setGroupIds}
        mode={mode}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <PickerDemo />,
};

export const PreselectedChips: Story = {
  render: () => (
    <PickerDemo initialUsers={['u_req', 'u_fin']} initialGroups={['g_fin']} />
  ),
};

export const UsersOnly: Story = {
  render: () => <PickerDemo mode="users-only" initialUsers={['u_mgr']} />,
};

export const EmptyGroups: Story = {
  render: () => <PickerDemo groups={[]} />,
};
