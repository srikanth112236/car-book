import { useState, useEffect } from 'react';
import { useCan } from '@/app/permissions';
import { useAllVehicles } from '@/features/fleet/hooks/useFleet';
import { PageHeader } from '@/shared/components/layout/PageHeader';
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
import { useBranchStore } from '@/app/branch-store';
import { Plus, Search, Edit2, Trash2, Shield, Cpu, Sparkles, SlidersHorizontal, CheckCircle, Star } from 'lucide-react';

export type FeatureGroupCategory = 'Safety' | 'Comfort' | 'Technology' | 'Performance' | 'Accessibility';

export interface VehicleFeatureItem {
  id: string;
  name: string;
  code: string;
  category: FeatureGroupCategory;
  description: string;
  isPopular?: boolean;
  status: 'Active' | 'Inactive';
}

const DEFAULT_FEATURES: VehicleFeatureItem[] = [
  {
    id: 'ft-ac',
    name: 'Dual-Zone AC',
    code: 'AC',
    category: 'Comfort',
    description: 'Automatic multi-zone climate control with rear seat AC vents.',
    isPopular: true,
    status: 'Active',
  },
  {
    id: 'ft-bt',
    name: 'Bluetooth Audio',
    code: 'BT',
    category: 'Technology',
    description: 'Wireless Bluetooth audio streaming & hands-free calling support.',
    isPopular: true,
    status: 'Active',
  },
  {
    id: 'ft-gps',
    name: 'GPS Navigation',
    code: 'GPS',
    category: 'Technology',
    description: 'Real-time turn-by-turn satellite navigation with live traffic updates.',
    isPopular: true,
    status: 'Active',
  },
  {
    id: 'ft-wifi',
    name: '4G WiFi Hotspot',
    code: 'WIFI',
    category: 'Technology',
    description: 'High-speed cellular Internet hotspot for connected passengers.',
    isPopular: false,
    status: 'Active',
  },
  {
    id: 'ft-usb',
    name: 'USB-C Fast Charging',
    code: 'USB',
    category: 'Technology',
    description: 'Multiple 65W fast-charging USB ports across front and rear seats.',
    isPopular: true,
    status: 'Active',
  },
  {
    id: 'ft-leather',
    name: 'Leather Seats',
    code: 'LEATHER',
    category: 'Comfort',
    description: 'Premium ventilated genuine leather upholstery with seat heaters.',
    isPopular: true,
    status: 'Active',
  },
  {
    id: 'ft-baby',
    name: 'Baby Safety Seat',
    code: 'BABY_SEAT',
    category: 'Safety',
    description: 'ISOFIX compatible rear child safety seat attachment.',
    isPopular: false,
    status: 'Active',
  },
  {
    id: 'ft-wheelchair',
    name: 'Wheelchair Accessible',
    code: 'ACCESSIBLE',
    category: 'Accessibility',
    description: 'Modified side entry ramp and secured floor mounts for wheelchair access.',
    isPopular: false,
    status: 'Active',
  },
  {
    id: 'ft-sunroof',
    name: 'Panoramic Sunroof',
    code: 'SUNROOF',
    category: 'Performance',
    description: 'Electric dual-pane panoramic glass sunroof with power shade.',
    isPopular: true,
    status: 'Active',
  },
  {
    id: 'ft-dashcam',
    name: 'Security Dashcam',
    code: 'DASHCAM',
    category: 'Safety',
    description: 'Dual-lens 4K front and 1080p rear continuous recording camera.',
    isPopular: false,
    status: 'Active',
  },
  {
    id: 'ft-360cam',
    name: '360° Surround Camera',
    code: 'CAM_360',
    category: 'Safety',
    description: 'Top-down surround view parking sensors and obstacle detection.',
    isPopular: true,
    status: 'Active',
  },
  {
    id: 'ft-cruise',
    name: 'Adaptive Cruise Control',
    code: 'CRUISE_ADAPT',
    category: 'Safety',
    description: 'Radar-guided speed control with emergency braking and lane centering.',
    isPopular: false,
    status: 'Active',
  },
];

const STORAGE_KEY = 'admin_vehicle_features_v2';

export function FeaturesPage() {
  const can = useCan();
  const toast = useToast();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = useAllVehicles(activeBranchId);

  // Features state with persistence
  const [features, setFeatures] = useState<VehicleFeatureItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // fallback
    }
    return DEFAULT_FEATURES;
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(features));
    } catch {
      // ignore
    }
  }, [features]);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Active' | 'Inactive'>('All');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingFeature, setEditingFeature] = useState<VehicleFeatureItem | null>(null);
  const [deletingFeature, setDeletingFeature] = useState<VehicleFeatureItem | null>(null);

  // Form Fields
  const [formData, setFormData] = useState<{
    name: string;
    code: string;
    category: FeatureGroupCategory;
    description: string;
    isPopular: boolean;
    status: 'Active' | 'Inactive';
  }>({
    name: '',
    code: '',
    category: 'Technology',
    description: '',
    isPopular: false,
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

  // Calculate fleet usage stats for each feature
  const featureUsage = new Map<string, number>();
  for (const v of vehicles) {
    const list: string[] = v.featureIds ?? [];
    for (const f of list) {
      const match = features.find(
        (item) =>
          item.name.toLowerCase() === f.toLowerCase() ||
          item.code.toLowerCase() === f.toLowerCase() ||
          item.id === f,
      );
      const key = match ? match.id : f;
      featureUsage.set(key, (featureUsage.get(key) ?? 0) + 1);
    }
  }

  const totalVehiclesCount = vehicles.length;

  // Filtered features
  const filteredFeatures = features.filter((item) => {
    const matchesSearch =
      item.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.description.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCategory = selectedCategory === 'All' || item.category === selectedCategory;
    const matchesStatus = statusFilter === 'All' || item.status === statusFilter;
    return matchesSearch && matchesCategory && matchesStatus;
  });

  const categoriesList: FeatureGroupCategory[] = ['Safety', 'Technology', 'Comfort', 'Performance', 'Accessibility'];

  // Open Create
  const handleOpenCreate = () => {
    setEditingFeature(null);
    setFormData({
      name: '',
      code: '',
      category: 'Technology',
      description: '',
      isPopular: false,
      status: 'Active',
    });
    setFormErrors({});
    setIsModalOpen(true);
  };

  // Open Edit
  const handleOpenEdit = (ft: VehicleFeatureItem) => {
    setEditingFeature(ft);
    setFormData({
      name: ft.name,
      code: ft.code,
      category: ft.category,
      description: ft.description,
      isPopular: Boolean(ft.isPopular),
      status: ft.status,
    });
    setFormErrors({});
    setIsModalOpen(true);
  };

  // Save Feature
  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};

    if (!formData.name.trim()) {
      errors.name = 'Feature name is required';
    }
    if (!formData.code.trim()) {
      errors.code = 'Feature code is required';
    }
    if (!formData.description.trim()) {
      errors.description = 'Feature description is required';
    }

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    if (editingFeature) {
      setFeatures((prev) =>
        prev.map((f) =>
          f.id === editingFeature.id
            ? {
                ...f,
                name: formData.name.trim(),
                code: formData.code.trim().toUpperCase(),
                category: formData.category,
                description: formData.description.trim(),
                isPopular: formData.isPopular,
                status: formData.status,
              }
            : f,
        ),
      );
      toast(`Feature "${formData.name}" updated successfully`, 'ok');
    } else {
      const newFt: VehicleFeatureItem = {
        id: `ft-${Date.now()}`,
        name: formData.name.trim(),
        code: formData.code.trim().toUpperCase(),
        category: formData.category,
        description: formData.description.trim(),
        isPopular: formData.isPopular,
        status: formData.status,
      };
      setFeatures((prev) => [newFt, ...prev]);
      toast(`Feature "${formData.name}" added to catalogue`, 'ok');
    }

    setIsModalOpen(false);
  };

  // Confirm Delete
  const handleConfirmDelete = () => {
    if (!deletingFeature) return;
    setFeatures((prev) => prev.filter((f) => f.id !== deletingFeature.id));
    toast(`Feature "${deletingFeature.name}" deleted from catalogue`, 'ok');
    setDeletingFeature(null);
  };

  // Category badge styling helper
  const getCategoryBadgeTone = (cat: FeatureGroupCategory) => {
    switch (cat) {
      case 'Safety':
        return 'info';
      case 'Technology':
        return 'brand';
      case 'Comfort':
        return 'ok';
      case 'Performance':
        return 'warn';
      case 'Accessibility':
        return 'neutral';
      default:
        return 'neutral';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <PageHeader
          title="Vehicle Features Catalogue"
          description={`Equipment options & safety specifications — Active Hub: ${activeBranchName}`}
        />
        <Button onClick={handleOpenCreate} variant="primary" className="shrink-0 gap-2 font-medium">
          <Plus className="h-4 w-4" />
          Add Feature
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <Card className="flex items-center gap-4 p-4 border border-line bg-surface shadow-xs">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
            <SlidersHorizontal className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-ink-mute uppercase tracking-wider">Catalogue Items</p>
            <p className="text-2xl font-bold text-ink">{features.length}</p>
          </div>
        </Card>

        <Card className="flex items-center gap-4 p-4 border border-line bg-surface shadow-xs">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <Star className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-ink-mute uppercase tracking-wider">Popular Features</p>
            <p className="text-2xl font-bold text-ink">{features.filter((f) => f.isPopular).length}</p>
          </div>
        </Card>

        <Card className="flex items-center gap-4 p-4 border border-line bg-surface shadow-xs">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
            <CheckCircle className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-ink-mute uppercase tracking-wider">Active Options</p>
            <p className="text-2xl font-bold text-ink">{features.filter((f) => f.status === 'Active').length}</p>
          </div>
        </Card>

        <Card className="flex items-center gap-4 p-4 border border-line bg-surface shadow-xs">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <Cpu className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-ink-mute uppercase tracking-wider">Fleet Coverage</p>
            <p className="text-2xl font-bold text-ink">{totalVehiclesCount} Cars</p>
          </div>
        </Card>
      </div>

      {/* Filter and Category Pills */}
      <Card className="p-4 border border-line bg-surface space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <Input
              placeholder="Search feature by name, code, or description..."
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

        {/* Category Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-t border-line/60 pt-3">
          <button
            type="button"
            onClick={() => setSelectedCategory('All')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
              selectedCategory === 'All'
                ? 'bg-teal-700 text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            All Categories ({features.length})
          </button>
          {categoriesList.map((cat) => {
            const count = features.filter((f) => f.category === cat).length;
            const isSelected = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                  isSelected
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {cat} ({count})
              </button>
            );
          })}
        </div>
      </Card>

      {/* Features Grid */}
      {filteredFeatures.length === 0 ? (
        <Card className="p-8 text-center border border-dashed border-line">
          <Sparkles className="mx-auto h-10 w-10 text-ink-mute/50 mb-2" />
          <p className="text-base font-semibold text-ink">No features match your query</p>
          <p className="text-sm text-ink-mute mt-1">Try modifying your search or add a new feature.</p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredFeatures.map((ft) => {
            const equippedCount = featureUsage.get(ft.id) ?? featureUsage.get(ft.name) ?? featureUsage.get(ft.code) ?? 0;
            const pct = totalVehiclesCount > 0 ? Math.round((equippedCount / totalVehiclesCount) * 100) : 0;

            return (
              <Card key={ft.id} className="flex flex-col justify-between border border-line p-5 transition-all hover:shadow-md">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <CardTitle className="text-base font-bold text-ink">{ft.name}</CardTitle>
                        <Badge tone={getCategoryBadgeTone(ft.category)} className="text-[10px]">
                          {ft.category}
                        </Badge>
                        {ft.isPopular && (
                          <Badge tone="warn" className="text-[10px] gap-0.5">
                            <Star className="h-3 w-3 fill-amber-400 text-amber-500" />
                            Popular
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-slate-400">ID: {ft.code}</p>
                    </div>
                    <StatusBadge status={ft.status} />
                  </div>

                  <CardDescription className="mt-2 text-xs text-ink-soft line-clamp-2">
                    {ft.description}
                  </CardDescription>

                  {/* Fleet Coverage */}
                  <div className="mt-4 rounded-lg bg-slate-50 p-3 border border-slate-100 space-y-1.5">
                    <div className="flex justify-between text-xs font-medium text-slate-600">
                      <span>Equipped Fleet ({activeBranchName})</span>
                      <span className="font-bold text-slate-900">
                        {equippedCount} / {totalVehiclesCount} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full bg-teal-600 transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="mt-4 flex items-center justify-end gap-2 border-t border-line/60 pt-3">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleOpenEdit(ft)}
                    className="h-8 px-2.5 text-xs gap-1"
                    title="Edit Feature"
                  >
                    <Edit2 className="h-3.5 w-3.5" />
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setDeletingFeature(ft)}
                    className="h-8 px-2 text-xs"
                    title="Delete Feature"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      <Modal
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingFeature ? `Edit Feature: ${editingFeature.name}` : 'Add New Vehicle Feature'}
      >
        <form onSubmit={handleSave} className="space-y-4 pt-2">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Feature Name <span className="text-red-500">*</span>
              </label>
              <Input
                placeholder="e.g. Head-Up Display"
                value={formData.name}
                onChange={(e) => {
                  setFormData((p) => ({ ...p, name: e.target.value }));
                  if (formErrors.name) setFormErrors((p) => ({ ...p, name: '' }));
                }}
                error={formErrors.name}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Feature Code / Tag <span className="text-red-500">*</span>
              </label>
              <Input
                placeholder="e.g. HUD_DISPLAY"
                value={formData.code}
                onChange={(e) => {
                  setFormData((p) => ({ ...p, code: e.target.value.toUpperCase() }));
                  if (formErrors.code) setFormErrors((p) => ({ ...p, code: '' }));
                }}
                error={formErrors.code}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
              <Select
                value={formData.category}
                onChange={(val) => setFormData((p) => ({ ...p, category: val as FeatureGroupCategory }))}
                options={categoriesList.map((c) => ({ value: c, label: c }))}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
              <Select
                value={formData.status}
                onChange={(val) => setFormData((p) => ({ ...p, status: val as any }))}
                options={[
                  { value: 'Active', label: 'Active (Enabled)' },
                  { value: 'Inactive', label: 'Inactive (Disabled)' },
                ]}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Description <span className="text-red-500">*</span>
            </label>
            <Textarea
              placeholder="Detailed description of this feature option..."
              rows={3}
              value={formData.description}
              onChange={(e) => {
                setFormData((p) => ({ ...p, description: e.target.value }));
                if (formErrors.description) setFormErrors((p) => ({ ...p, description: '' }));
              }}
            />
            {formErrors.description && <p className="text-xs text-red-600 mt-1">{formErrors.description}</p>}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              id="isPopular"
              checked={formData.isPopular}
              onChange={(e) => setFormData((p) => ({ ...p, isPopular: e.target.checked }))}
              className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
            />
            <label htmlFor="isPopular" className="text-xs font-medium text-slate-700 cursor-pointer">
              Mark as Popular / Highlighted Feature
            </label>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-line">
            <Button type="button" variant="secondary" onClick={() => setIsModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              {editingFeature ? 'Save Changes' : 'Create Feature'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      {deletingFeature && (
        <Modal
          open={Boolean(deletingFeature)}
          onClose={() => setDeletingFeature(null)}
          title="Confirm Feature Removal"
        >
          <div className="space-y-4 pt-1">
            <p className="text-sm text-ink-soft">
              Are you sure you want to remove <strong className="text-ink font-semibold">"{deletingFeature.name}"</strong> ({deletingFeature.code}) from the catalogue?
            </p>
            <div className="flex justify-end gap-3 pt-3 border-t border-line">
              <Button type="button" variant="secondary" onClick={() => setDeletingFeature(null)}>
                Cancel
              </Button>
              <Button type="button" variant="danger" onClick={handleConfirmDelete}>
                Delete Feature
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}


