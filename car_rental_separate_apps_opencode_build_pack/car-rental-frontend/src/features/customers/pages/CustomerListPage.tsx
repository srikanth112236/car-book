import { useState, useMemo } from 'react';
import { useCan } from '@/app/permissions';
import { useCustomers, useDeleteCustomer } from '@/features/customers/hooks/useCustomers';
import { CustomerTable } from '@/features/customers/components/CustomerTable';
import { CustomerForm } from '@/features/customers/components/CustomerForm';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Drawer } from '@/shared/components/ui/Drawer';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useBranchStore } from '@/app/branch-store';
import type { Customer } from '@/features/customers/types';

export function CustomerListPage() {
  const can = useCan();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);

  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = useCustomers(page, search, activeBranchId);
  const deleteMutation = useDeleteCustomer();

  const filteredPage = useMemo(() => {
    if (!data) return data;
    if (activeBranchId === 'all') return data;

    const filtered = (data.data || []).filter((c: any) => {
      if (c.branchId) {
        return c.branchId.toLowerCase() === activeBranchId.toLowerCase();
      }
      if (c.city || c.location || c.homeCity) {
        return (
          (c.city && c.city.toLowerCase() === activeCity.toLowerCase()) ||
          (c.location && c.location.toLowerCase().includes(activeCity.toLowerCase())) ||
          (c.homeCity && c.homeCity.toLowerCase() === activeCity.toLowerCase())
        );
      }
      return false;
    });

    return {
      ...data,
      data: filtered,
    };
  }, [data, activeBranchId, activeCity]);

  if (!can('customers.view')) return <AccessDenied permission="customers.view" />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Customers"
        description={`Permanent customer records with full history — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            {can('customers.create') ? (
              <Button onClick={() => { setEditingCustomer(null); setCreating(true); }}>
                + New customer
              </Button>
            ) : undefined}
          </div>
        }
      />
      <form
        className="card p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
        }}
      >
        <label htmlFor="cu-search" className="field-label font-bold text-slate-700">
          Search Customers
        </label>
        <input
          id="cu-search"
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search by customer name, mobile number, email, or customer ID..."
          className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm focus:border-teal-500 focus:outline-none shadow-xs"
        />
      </form>
      <CustomerTable
        page={filteredPage}
        loading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        onPage={setPage}
        onEdit={(customer) => {
          setEditingCustomer(customer);
          setCreating(true);
        }}
        onDelete={(customer) => {
          deleteMutation.mutate(customer._id);
        }}
      />
      <Drawer
        open={creating}
        onClose={() => { setCreating(false); setEditingCustomer(null); }}
        title={editingCustomer ? `Edit Customer: ${editingCustomer.customerNumber}` : 'New Customer Record'}
      >
        <CustomerForm
          initialData={editingCustomer}
          onDone={() => { setCreating(false); setEditingCustomer(null); }}
        />
      </Drawer>
    </div>
  );
}
