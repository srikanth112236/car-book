import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import { cn } from '@/lib/cn';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { TableSkeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';

interface DataTableProps<T> {
  columns: ColumnDef<T, unknown>[];
  data: T[];
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  renderMobileCard?: (item: T, index: number) => React.ReactNode;
}

export function DataTable<T>({
  columns,
  data,
  loading,
  error,
  onRetry,
  emptyTitle = 'No records yet',
  emptyDescription = 'Try adjusting filters, or create a new record to get started.',
  renderMobileCard,
}: DataTableProps<T>) {
  const table = useReactTable({ columns, data, getCoreRowModel: getCoreRowModel() });

  if (loading) return <TableSkeleton />;
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (data.length === 0) return <EmptyState title={emptyTitle} description={emptyDescription} />;

  return (
    <>
      {/* Desktop Table View (>= md screen) */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-line bg-surface shadow-xs">
        <table className="w-full min-w-160 border-collapse text-left text-sm">
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id} className="border-b border-line bg-[#f7f9f8]">
                {hg.headers.map((h) => (
                  <th key={h.id} scope="col" className="whitespace-nowrap px-4 py-3 font-semibold text-ink-soft">
                    {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr key={row.id} className="border-b border-line last:border-0 hover:bg-brand-50/50 transition-colors">
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className={cn('px-4 py-3 text-ink')}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile Card List View (< md screen) */}
      <div className="block md:hidden space-y-3">
        {table.getRowModel().rows.map((row, index) => {
          if (renderMobileCard) {
            return (
              <div key={row.id} className="rounded-xl border border-line bg-surface p-4 shadow-xs">
                {renderMobileCard(row.original, index)}
              </div>
            );
          }

          const visibleCells = row.getVisibleCells();
          const primaryCell = visibleCells[0];
          const actionCell = visibleCells.find(
            (c) => c.column.id.toLowerCase().includes('action') || c.column.id.toLowerCase().includes('option'),
          );
          const detailCells = visibleCells.filter((c) => c !== primaryCell && c !== actionCell);

          return (
            <div
              key={row.id}
              className="rounded-2xl border border-line bg-surface p-4 shadow-sm hover:border-brand-300 transition-all space-y-3"
            >
              {/* Primary Header Row */}
              {primaryCell && (
                <div className="border-b border-line/60 pb-2.5 flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0 font-bold text-ink">
                    {flexRender(primaryCell.column.columnDef.cell, primaryCell.getContext())}
                  </div>
                </div>
              )}

              {/* Detail Key-Value Pairs */}
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                {detailCells.map((cell) => {
                  const headerTitle =
                    typeof cell.column.columnDef.header === 'string'
                      ? cell.column.columnDef.header
                      : cell.column.id;

                  return (
                    <div key={cell.id} className="space-y-0.5 min-w-0">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute truncate">
                        {headerTitle}
                      </div>
                      <div className="font-medium text-ink break-words">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Actions Row at bottom for ergonomic thumb tapping */}
              {actionCell && (
                <div className="border-t border-line/60 pt-2.5 flex items-center justify-end gap-2">
                  {flexRender(actionCell.column.columnDef.cell, actionCell.getContext())}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
