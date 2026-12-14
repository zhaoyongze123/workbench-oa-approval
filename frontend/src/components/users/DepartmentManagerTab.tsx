import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/composite/EmptyState';
import { FormDialog } from '@/components/composite/FormDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, type DepartmentItem, type DirectoryUser } from '@/lib/api';

const NONE_VALUE = '__none__';

export function DepartmentManagerTab({ users }: { users: DirectoryUser[] }) {
  const qc = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<DepartmentItem | null>(null);
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState<string>(NONE_VALUE);
  const [headUserId, setHeadUserId] = useState<string>(NONE_VALUE);
  const [deleteTarget, setDeleteTarget] = useState<DepartmentItem | null>(null);

  const deptsQuery = useQuery({
    queryKey: ['admin-departments'],
    queryFn: api.listAdminDepartments,
  });

  const departments = deptsQuery.data?.departments ?? [];
  const deptNameMap = new Map(departments.map((d) => [d.id, d.name]));

  const openCreate = () => {
    setEditing(null);
    setName('');
    setParentId(NONE_VALUE);
    setHeadUserId(NONE_VALUE);
    setDialogOpen(true);
  };

  const openEdit = (dept: DepartmentItem) => {
    setEditing(dept);
    setName(dept.name);
    setParentId(dept.parentId ?? NONE_VALUE);
    setHeadUserId(dept.headUserId ?? NONE_VALUE);
    setDialogOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: name.trim(),
        parentId: parentId === NONE_VALUE ? null : parentId,
        headUserId: headUserId === NONE_VALUE ? null : headUserId,
      };
      return editing
        ? api.updateDepartment(editing.id, payload)
        : api.createDepartment(payload);
    },
    onSuccess: () => {
      toast.success(editing ? '部门已更新' : '部门已创建');
      setDialogOpen(false);
      void qc.invalidateQueries({ queryKey: ['admin-departments'] });
      void qc.invalidateQueries({ queryKey: ['departments'] });
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '操作失败');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteDepartment(id),
    onSuccess: () => {
      toast.success('部门已删除');
      setDeleteTarget(null);
      void qc.invalidateQueries({ queryKey: ['admin-departments'] });
      void qc.invalidateQueries({ queryKey: ['departments'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '删除失败');
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-xs text-muted-foreground">
          共 {departments.length} 个部门，用于驱动「部门负责人」审批解析与表单部门选择。
        </div>
        <Button size="sm" className="gap-1.5" onClick={openCreate}>
          <Plus data-oa-icon-motion="add" className="h-3.5 w-3.5" />
          新建部门
        </Button>
      </div>

      <Table>
        <TableHeader>
            <TableRow>
              <TableHead>部门名称</TableHead>
              <TableHead>上级部门</TableHead>
              <TableHead>部门负责人</TableHead>
              <TableHead>成员数</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {deptsQuery.isLoading ? (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="py-10 text-center text-sm text-muted-foreground"
                >
                  加载部门列表中…
                </TableCell>
              </TableRow>
            ) : departments.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="p-0">
                  <EmptyState
                    icon={<Building2 className="h-5 w-5" />}
                    title="暂无部门"
                    description="创建部门并指定部门负责人后，可用于自动解析审批人与表单部门选择。"
                    action={
                      <Button size="sm" className="gap-1.5" onClick={openCreate}>
                        <Plus data-oa-icon-motion="add" className="h-3.5 w-3.5" />
                        新建部门
                      </Button>
                    }
                  />
                </TableCell>
              </TableRow>
            ) : (
              departments.map((dept) => (
                <TableRow key={dept.id}>
                  <TableCell className="font-medium">
                    <div className="flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-muted-foreground" />
                      <span>{dept.name}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {dept.parentId ? (deptNameMap.get(dept.parentId) ?? '-') : '顶级部门'}
                  </TableCell>
                  <TableCell>
                    {dept.headUserName ? (
                      <Badge variant="secondary" className="text-xs font-normal">
                        {dept.headUserName}
                      </Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">未指定</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs tabular-nums">
                    {dept.memberCount}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => openEdit(dept)}
                      >
                        <Pencil data-oa-icon-motion="edit" className="mr-1 h-3 w-3" />
                        编辑
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                        onClick={() => setDeleteTarget(dept)}
                      >
                        <Trash2 className="mr-1 h-3 w-3" />
                        删除
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
      </Table>

      <FormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={editing ? '编辑部门' : '新建部门'}
        submitLabel={editing ? '保存' : '创建'}
        submitting={saveMutation.isPending}
        submitDisabled={!name.trim()}
        onSubmit={() => saveMutation.mutate()}
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium" htmlFor="dept-name-input">
              部门名称
            </label>
            <Input
              id="dept-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：产品研发部"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium">上级部门（可选）</label>
            <Select value={parentId} onValueChange={setParentId}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>无（顶级部门）</SelectItem>
                {departments
                  .filter((d) => d.id !== editing?.id)
                  .map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium">部门负责人</label>
            <Select value={headUserId} onValueChange={setHeadUserId}>
              <SelectTrigger aria-label="选择部门负责人">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>暂不指定</SelectItem>
                {users.map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.displayName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </FormDialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={`删除部门「${deleteTarget?.name ?? ''}」？`}
        description="仅当部门下无子部门且无成员时可删除。"
        confirmLabel="确认删除"
        cancelLabel="取消"
        variant="destructive"
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
      />
    </div>
  );
}
