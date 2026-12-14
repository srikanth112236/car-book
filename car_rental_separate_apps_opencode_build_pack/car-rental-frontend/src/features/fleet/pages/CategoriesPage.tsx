import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useAllVehicles } from '@/features/fleet/hooks/useFleet';
import { FleetPageHeader } from '@/features/fleet/components/FleetHelp';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Modal } from '@/shared/components/ui/Modal';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';
import { useBranchStore } from '@/app/branch-store';
import { Plus, Search, Edit2, Trash2, Tag, Car, Layers, CheckCircle } from 'lucide-react';

export interface VehicleCategoryItem {
  id: string;
  name: string;
  code: string;
  description: string;
  baseDailyRate: number;
  transmission: 'Automatic' | 'Manual' | 'Any';
  seats: number;
  status: 'Active' | 'Inactive';
}

const DEFAULT_CATEGORIES: VehicleCategoryItem[] = [
  {
    id: 'cat-suv',
    name: 'SUV & Crossover',
    code: 'SUV',
    description: 'Spacious 7-seater & 5-seater SUVs built for rugged comfort and long trips.',
    baseDailyRate: 3500,
    transmission: 'Automatic',
    seats: 7,
    status: 'Active',
  },
  {
    id: 'cat-sedan',
    name: 'Executive Sedan',
    code: 'SEDAN',
    description: 'Comfortable city and highway sedans with premium interiors and high fuel economy.',
    baseDailyRate: 2200,
    transmission: 'Automatic',
    seats: 5,
    status: 'Active',
  },
  {
    id: 'cat-hatchback',
    name: 'Economy Hatchback',
    code: 'HATCH',
    description: 'Agile, compact hatchbacks ideal for quick city drives and tight parking.',
    baseDailyRate: 1500,
    transmission: 'Manual',
    seats: 4,
    status: 'Active',
  },
  {
    id: 'cat-luxury',
    name: 'Luxury Prestige',
    code: 'LUX',
    description: 'High-end luxury sedans and sports cars for VIP business travel.',
    baseDailyRate: 6500,
    transmission: 'Automatic',
    seats: 5,
    status: 'Active',
  },
  {
    id: 'cat-ev',
    name: 'Electric EV',
    code: 'EV',
    description: 'Zero-emission electric vehicles with instant torque and fast charging.',
    baseDailyRate: 2800,
    transmission: 'Automatic',
    seats: 5,
    status: 'Active',
  },
  {
    id: 'cat-minivan',
    name: 'Family Minivan',
    code: 'VAN',
    description: 'High capacity 8-10 seater minivans for large group tours and corporate shuttles.',
    baseDailyRate: 4200,
    transmission: 'Manual',
    seats: 8,
    status: 'Active',
  },
];

const STORAGE_KEY = 'admin_vehicle_categories_v2';

export function CategoriesPage() {
  const can = useCan();
  const toast = useToast();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = useAllVehicles(activeBranchId);

  // Categories are server-persisted per tenant (no localStorage).
  const [categories, setCategories] = useState<VehicleCategoryItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const rows = await api<any[]>('/vehicle-categories');
        if (cancelled) return;
        setCategories(
          (rows ?? []).map((c) => ({
            id: String(c._id ?? c.id),
            name: c.name,
            code: c.code,
            description: c.description || '',
            baseDailyRate: Number(c.baseDailyRate) || 0,
            transmission: c.transmission || 'Any',
            seats: Number(c.seats) || 5,
            status: c.status === 'Inactive' ? 'Inactive' : 'Active',
          })),
        );
      } catch {
        /* keep empty state */
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  // Search & Filter state
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Active' | 'Inactive'>('All');

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<VehicleCategoryItem | null>(null);
  const [deletingCategory, setDeletingCategory] = useState<VehicleCategoryItem | null>(null);

  // Form Fields
  const [formData, setFormData] = useState<{
    name: string;
    code: string;
    description: string;
    baseDailyRate: string;
    transmission: 'Automatic' | 'Manual' | 'Any';
    seats: string;
    status: 'Active' | 'Inactive';
  }>({
    name: '',
    code: '',
    description: '',
    baseDailyRate: '2500',
    transmission: 'Automatic',
    seats: '5',
    status: 'Active',
  });

  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  if (!can('vehicles.view')) return <AccessDenied permission="vehicles.view" />;
  if (isLoading) return <Skeleton className="h-48 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  const vehicles = (data?.data ?? []).filter((v: any) => {
    if (activeBranchId === 'all') return true;
    if (v.branchId) return v.branchId.toLowerCase() === activeBranchId.toLowerCase();
    if (v.city) return v.city.toLowerCase() === activeCity.toLowerCase();
    return false;
  });

  // Calculate fleet stats per category
  const categoryStats = new Map<string, { total: number; available: number }>();
  for (const v of vehicles) {
    const rawCat = (v.categoryId || 'Uncategorized').trim();
    // match against category names or codes
    let matchedName = rawCat;
    const matchedObj = categories.find(
      (c) => c.name.toLowerCase() === rawCat.toLowerCase() || c.code.toLowerCase() === rawCat.toLowerCase(),
    );
    if (matchedObj) matchedName = matchedObj.name;

    const g = categoryStats.get(matchedName) ?? { total: 0, available: 0 };
    g.total += 1;
    if (v.status === 'Available') g.available += 1;
    categoryStats.set(matchedName, g);
  }

  // Filtered categories for UI display
  const filteredCategories = categories.filter((cat) => {
    const matchesSearch =
      cat.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      cat.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
      cat.description.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === 'All' || cat.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  // Open Create Modal
  const handleOpenCreate = () => {
    setEditingCategory(null);
    setFormData({
      name: '',
      code: '',
      description: '',
      baseDailyRate: '2500',
      transmission: 'Automatic',
      seats: '5',
      status: 'Active',
    });
    setFormErrors({});
    setIsModalOpen(true);
  };

  // Open Edit Modal
  const handleOpenEdit = (cat: VehicleCategoryItem) => {
    setEditingCategory(cat);
    setFormData({
      name: cat.name,
      code: cat.code,
      description: cat.description,
      baseDailyRate: cat.baseDailyRate.toString(),
      transmission: cat.transmission,
      seats: cat.seats.toString(),
      status: cat.status,
    });
    setFormErrors({});
    setIsModalOpen(true);
  };

  // Validate and Save
  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};

    if (!formData.name.trim()) {
      errors.name = 'Give the category a name';
    }
    const rateNum = parseFloat(formData.baseDailyRate);
    if (isNaN(rateNum) || rateNum <= 0) {
      errors.baseDailyRate = 'Enter a valid daily rate greater than 0';
    }
    const seatsNum = parseInt(formData.seats, 10);
    if (isNaN(seatsNum) || seatsNum <= 0 || seatsNum > 20) {
      errors.seats = 'Seating capacity must be between 1 and 20';
    }

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    // The short code is an internal label. Owners never need to type it.
    const derivedCode =
      formData.code.trim() ||
      formData.name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 24) ||
      'CATEGORY';

    const payload = {
      name: formData.name.trim(),
      code: derivedCode,
      description: formData.description.trim(),
      baseDailyRate: rateNum,
      transmission: formData.transmission,
      seats: seatsNum,
      status: formData.status,
    };
    const toItem = (c: any): VehicleCategoryItem => ({
      id: String(c._id ?? c.id),
      name: c.name,
      code: c.code,
      description: c.description || '',
      baseDailyRate: Number(c.baseDailyRate) || 0,
      transmission: c.transmission || 'Any',
      seats: Number(c.seats) || 5,
      status: c.status === 'Inactive' ? 'Inactive' : 'Active',
    });
    void (async () => {
      try {
        if (editingCategory) {
          const updated = await api<any>(`/vehicle-categories/${editingCategory.id}`, {
            method: 'PATCH',
            body: payload,
          });
          setCategories((prev) => prev.map((c) => (c.id === editingCategory.id ? toItem(updated) : c)));
          toast(`Category "${formData.name}" updated successfully`, 'ok');
        } else {
          const created = await api<any>('/vehicle-categories', { method: 'POST', body: payload });
          setCategories((prev) => [toItem(created), ...prev]);
          toast(`Category "${formData.name}" created successfully`, 'ok');
        }
        setIsModalOpen(false);
      } catch (err: any) {
        toast(err?.message || 'Could not save category', 'danger');
      }
    })();
  };

  // Confirm Delete
  const handleConfirmDelete = () => {
    if (!deletingCategory) return;
    const target = deletingCategory;
    void (async () => {
      try {
        await api(`/vehicle-categories/${target.id}`, { method: 'DELETE' });
        setCategories((prev) => prev.filter((c) => c.id !== target.id));
        toast(`Category "${target.name}" removed`, 'ok');
      } catch (err: any) {
        toast(err?.message || 'Could not remove category', 'danger');
      } finally {
        setDeletingCategory(null);
      }
    })();
  };

  const totalCategoriesCount = categories.length;
  const activeCategoriesCount = categories.filter((c) => c.status === 'Active').length;
  const totalFleetVehicles = vehicles.length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <FleetPageHeader
          title="Vehicle categories"
          description={`Your own way of grouping vehicles for customers, for ${activeBranchName}.`}
          help={{
            title: 'Vehicle categories — how to use them',
            intro:
              'A category is a label like “Premium SUV” or “Tempo Traveller” that customers and staff understand. It groups vehicles with a similar daily price, gearbox and seating.',
            sections: [
              {
                heading: 'Category, asset class or feature?',
                body: 'Asset class decides the rules (papers and driver licence). Category is how you sell the vehicle. Features are extras such as AC or GPS.',
              },
              {
                heading: 'Daily price',
                body: 'This is a starting price for the category. Exact prices for a date or route belong on Rate cards.',
              },
              {
                heading: 'Turning a category off',
                body: 'An inactive category stays in your history and on existing vehicles, but staff cannot choose it for a new vehicle.',
              },
            ],
          }}
        />
        <Button onClick={handleOpenCreate} variant="primary" className="shrink-0 gap-2 font-medium">
          <Plus className="h-4 w-4" />
          Add category
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="flex items-center gap-4 p-4 border border-line bg-surface shadow-xs">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
            <Layers className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-ink-mute uppercase tracking-wider">Total Categories</p>
            <p className="text-2xl font-bold text-ink">{totalCategoriesCount}</p>
          </div>
        </Card>

        <Card className="flex items-center gap-4 p-4 border border-line bg-surface shadow-xs">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
            <CheckCircle className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-ink-mute uppercase tracking-wider">Active Categories</p>
            <p className="text-2xl font-bold text-ink">{activeCategoriesCount}</p>
          </div>
        </Card>

        <Card className="flex items-center gap-4 p-4 border border-line bg-surface shadow-xs">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <Car className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-ink-mute uppercase tracking-wider">Vehicles in branch</p>
            <p className="text-2xl font-bold text-ink">{totalFleetVehicles}</p>
          </div>
        </Card>
      </div>

      {/* Search & Status Filter Bar */}
      <Card className="p-4 border border-line bg-surface">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <Input
              placeholder="Search categories by name or description"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              leftIcon={<Search className="h-4 w-4 text-slate-400" />}
            />
          </div>
          <div className="w-full sm:w-48">
            <Select
              value={statusFilter}
              onChange={(val) => setStatusFilter(val as any)}
              options={[
                { value: 'All', label: 'All Statuses' },
                { value: 'Active', label: 'Active Only' },
                { value: 'Inactive', label: 'Inactive Only' },
              ]}
            />
          </div>
        </div>
      </Card>

      {/* Categories Grid */}
      {filteredCategories.length === 0 ? (
        <Card className="p-8 text-center border border-dashed border-line">
          <Tag className="mx-auto h-10 w-10 text-ink-mute/50 mb-2" />
          <p className="text-base font-semibold text-ink">No categories found</p>
          <p className="text-sm text-ink-mute mt-1">Try adjusting your search filter or add a new category.</p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {filteredCategories.map((cat) => {
            const stats = categoryStats.get(cat.name) ?? { total: 0, available: 0 };
            const availPct = stats.total > 0 ? Math.round((stats.available / stats.total) * 100) : 0;

            return (
              <Card key={cat.id} className="relative flex flex-col justify-between border border-line p-5 transition-all hover:shadow-md">
                <div>
                  {/* Category Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <CardTitle className="text-lg font-bold text-ink">{cat.name}</CardTitle>
                      </div>
                      <CardDescription className="mt-1 line-clamp-2 text-xs text-ink-mute">
                        {cat.description || 'No description provided.'}
                      </CardDescription>
                    </div>
                    <StatusBadge status={cat.status} />
                  </div>

                  {/* Specs & Pricing Badge */}
                  <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center border border-slate-100">
                    <div>
                      <span className="block text-[10px] font-semibold text-slate-400 uppercase">Daily Rate</span>
                      <span className="text-sm font-bold text-teal-700">₹{cat.baseDailyRate.toLocaleString('en-IN')}</span>
                    </div>
                    <div>
                      <span className="block text-[10px] font-semibold text-slate-400 uppercase">Gear</span>
                      <span className="text-xs font-semibold text-slate-700">{cat.transmission}</span>
                    </div>
                    <div>
                      <span className="block text-[10px] font-semibold text-slate-400 uppercase">Seats</span>
                      <span className="text-xs font-semibold text-slate-700">{cat.seats} Person</span>
                    </div>
                  </div>

                  {/* Vehicle Fleet Availability */}
                  <div className="mt-4 space-y-1.5">
                    <div className="flex justify-between text-xs font-medium text-ink-soft">
                      <span>Fleet Availability ({activeBranchName})</span>
                      <span className="font-semibold text-ink">
                        {stats.available} / {stats.total} free
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full bg-teal-600 transition-all duration-300"
                        style={{ width: `${availPct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Card Actions */}
                <div className="mt-5 flex items-center justify-between border-t border-line/60 pt-3">
                  <Link
                    to="/admin/vehicles"
                    className="text-xs font-semibold text-brand-700 hover:underline flex items-center gap-1"
                  >
                    View Vehicles →
                  </Link>

                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleOpenEdit(cat)}
                      className="h-8 px-2.5 text-xs gap-1"
                      title="Edit Category"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => setDeletingCategory(cat)}
                      className="h-8 px-2 text-xs"
                      title="Delete Category"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create / Edit Category Modal */}
      <Modal
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingCategory ? `Edit Category: ${editingCategory.name}` : 'Create New Vehicle Category'}
      >
        <form onSubmit={handleSave} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Category name <span className="text-red-500">*</span>
            </label>
            <Input
              placeholder="e.g. Premium SUV"
              value={formData.name}
              onChange={(e) => {
                setFormData((p) => ({ ...p, name: e.target.value }));
                if (formErrors.name) setFormErrors((p) => ({ ...p, name: '' }));
              }}
              error={formErrors.name}
            />
            <p className="mt-1 text-[11px] text-ink-mute">
              Use the words your customers use. This name appears on vehicle cards and quotes.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Usual daily price (₹) <span className="text-red-500">*</span>
              </label>
              <Input
                type="number"
                placeholder="2500"
                value={formData.baseDailyRate}
                onChange={(e) => {
                  setFormData((p) => ({ ...p, baseDailyRate: e.target.value }));
                  if (formErrors.baseDailyRate) setFormErrors((p) => ({ ...p, baseDailyRate: '' }));
                }}
                error={formErrors.baseDailyRate}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Transmission</label>
              <Select
                value={formData.transmission}
                onChange={(val) => setFormData((p) => ({ ...p, transmission: val as any }))}
                options={[
                  { value: 'Automatic', label: 'Automatic' },
                  { value: 'Manual', label: 'Manual' },
                  { value: 'Any', label: 'Any / Both' },
                ]}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Seating Capacity</label>
              <Input
                type="number"
                placeholder="5"
                value={formData.seats}
                onChange={(e) => {
                  setFormData((p) => ({ ...p, seats: e.target.value }));
                  if (formErrors.seats) setFormErrors((p) => ({ ...p, seats: '' }));
                }}
                error={formErrors.seats}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
            <Select
              value={formData.status}
              onChange={(val) => setFormData((p) => ({ ...p, status: val as any }))}
              options={[
                { value: 'Active', label: 'Active (Available for Fleet)' },
                { value: 'Inactive', label: 'Inactive' },
              ]}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
            <Textarea
              placeholder="Provide key details about this vehicle category..."
              rows={3}
              value={formData.description}
              onChange={(e) => setFormData((p) => ({ ...p, description: e.target.value }))}
            />
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-line">
            <Button type="button" variant="secondary" onClick={() => setIsModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              {editingCategory ? 'Save Changes' : 'Create Category'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      {deletingCategory && (
        <Modal
          open={Boolean(deletingCategory)}
          onClose={() => setDeletingCategory(null)}
          title="Confirm Deletion"
        >
          <div className="space-y-4 pt-1">
            <p className="text-sm text-ink-soft">
              Are you sure you want to delete the category{' '}
              <strong className="text-ink font-semibold">"{deletingCategory.name}"</strong> ({deletingCategory.code})?
            </p>
            <p className="text-xs text-red-600 bg-red-50 p-2.5 rounded-lg border border-red-200">
              ⚠️ Warning: Existing vehicles associated with this category will remain, but will need reassignment.
            </p>
            <div className="flex justify-end gap-3 pt-3 border-t border-line">
              <Button type="button" variant="secondary" onClick={() => setDeletingCategory(null)}>
                Cancel
              </Button>
              <Button type="button" variant="danger" onClick={handleConfirmDelete}>
                Delete Category
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}


