import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { DataTablePagination } from './DataTablePagination';

const meta: Meta<typeof DataTablePagination> = {
  title: 'Composite/DataTablePagination',
  component: DataTablePagination,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj<typeof DataTablePagination>;

function InteractivePagination({
  initialPage = 1,
  initialPageSize = 10,
  total = 48,
}: {
  initialPage?: number;
  initialPageSize?: number;
  total?: number;
}) {
  const [page, setPage] = useState(initialPage);
  const [pageSize, setPageSize] = useState(initialPageSize);
  return (
    <div className="max-w-3xl rounded-lg border bg-card p-4">
      <DataTablePagination
        page={page}
        pageSize={pageSize}
        total={total}
        onPageChange={setPage}
        onPageSizeChange={(next) => {
          setPageSize(next);
          setPage(1);
        }}
      />
    </div>
  );
}

export const Default: Story = {
  render: () => <InteractivePagination total={48} />,
};

export const ManyPagesWithEllipsis: Story = {
  render: () => (
    <InteractivePagination initialPage={6} initialPageSize={10} total={186} />
  ),
};

export const EmptyOrSinglePage: Story = {
  render: () => <InteractivePagination total={5} />,
};
