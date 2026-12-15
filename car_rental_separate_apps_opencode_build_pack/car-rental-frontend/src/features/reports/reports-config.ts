export interface ReportDef {
  key: string;
  label: string;
  description: string;
  endpoint: string;
  filters: ('dates' | 'status' | 'search' | 'branch')[];
  statusOptions?: string[];
  columns: { key: string; label: string; money?: boolean; date?: boolean }[];
}

function pick(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], obj);
}

export function getCell(row: unknown, key: string): string {
  const v = pick(row, key);
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** Mask sensitive identifiers in exported files while keeping rows useful. */
export function maskPiiCell(key: string, label: string, value: string): string {
  if (value === '—' || !value) return value;
  const field = `${key} ${label}`.toLowerCase();
  if (/phone|mobile|contact/.test(field)) {
    const digits = value.replace(/\s+/g, '');
    return digits.length <= 4 ? '****' : `${'*'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
  }
  if (/email/.test(field)) {
    const [local, domain] = value.split('@');
    if (!domain) return '***';
    return `${local.slice(0, 1)}***@${domain}`;
  }
  if (/aadhaar|pan|account|ifsc|license|licence|gstin|bank/.test(field)) {
    const compact = value.replace(/\s+/g, '');
    return compact.length <= 4 ? '****' : `${'*'.repeat(Math.max(0, compact.length - 4))}${compact.slice(-4)}`;
  }
  return value;
}

export const REPORTS: ReportDef[] = [
  {
    key: 'bookings',
    label: 'Bookings',
    description: 'Every booking with status and schedule.',
    endpoint: '/reports/bookings',
    filters: ['dates', 'status', 'branch'],
    statusOptions: ['Draft', 'Pending', 'Confirmed', 'Completed', 'Cancelled'],
    columns: [
      { key: 'bookingNumber', label: 'Booking' },
      { key: 'status', label: 'Status' },
      { key: 'bookingType', label: 'Type' },
      { key: 'scheduledAt', label: 'Scheduled', date: true },
    ],
  },
  {
    key: 'revenue',
    label: 'Revenue',
    description: 'Collected payments with totals.',
    endpoint: '/reports/revenue',
    filters: ['dates'],
    columns: [
      { key: 'paymentNumber', label: 'Payment' },
      { key: 'amount', label: 'Amount', money: true },
      { key: 'method', label: 'Method' },
      { key: 'paidAt', label: 'Paid at', date: true },
    ],
  },
  {
    key: 'leads',
    label: 'Leads',
    description: 'Pipeline intake with sources.',
    endpoint: '/reports/leads',
    filters: ['dates', 'status'],
    statusOptions: ['New', 'Contacted', 'Qualified', 'Confirmed', 'Lost'],
    columns: [
      { key: 'leadNumber', label: 'Lead' },
      { key: 'name', label: 'Name' },
      { key: 'phone', label: 'Phone' },
      { key: 'status', label: 'Status' },
      { key: 'source', label: 'Source' },
    ],
  },
  {
    key: 'lead-conversion',
    label: 'Lead conversion',
    description: 'Funnel counts with conversion rate.',
    endpoint: '/reports/lead-conversion',
    filters: ['dates'],
    columns: [
      { key: '_id', label: 'Stage' },
      { key: 'count', label: 'Count' },
    ],
  },
  {
    key: 'fleet-utilization',
    label: 'Fleet utilization',
    description: 'Vehicle states and active trips.',
    endpoint: '/reports/fleet-utilization',
    filters: [],
    columns: [],
  },
  {
    key: 'vehicle-pnl',
    label: 'Asset P&L',
    description: 'Revenue, operating cost, finance/depreciation and net profit per asset.',
    endpoint: '/reports/vehicle-pnl',
    filters: ['dates', 'branch'],
    columns: [
      { key: 'registration', label: 'Asset' },
      { key: 'assetClass', label: 'Class' },
      { key: 'revenue', label: 'Revenue', money: true },
      { key: 'operatingExpenses', label: 'Operating cost', money: true },
      { key: 'assetCost', label: 'Finance/depreciation', money: true },
      { key: 'totalCost', label: 'Total cost', money: true },
      { key: 'netProfit', label: 'Net profit', money: true },
      { key: 'marginPct', label: 'Margin %' },
      { key: 'bookings', label: 'Bookings' },
      { key: 'utilisationPct', label: 'Utilisation %' },
    ],
  },
  {
    key: 'branch-pnl',
    label: 'Branch P&L',
    description: 'Per-branch revenue, operating cost, asset cost and net profit. Totals equal the consolidated view.',
    endpoint: '/reports/branch-pnl',
    filters: ['dates', 'branch'],
    columns: [
      { key: 'branchName', label: 'Branch' },
      { key: 'city', label: 'City' },
      { key: 'revenue', label: 'Revenue', money: true },
      { key: 'operatingExpenses', label: 'Operating cost', money: true },
      { key: 'assetCost', label: 'Asset cost', money: true },
      { key: 'totalCost', label: 'Total cost', money: true },
      { key: 'netProfit', label: 'Net profit', money: true },
      { key: 'marginPct', label: 'Margin %' },
      { key: 'bookings', label: 'Bookings' },
      { key: 'vehicles', label: 'Assets' },
      { key: 'maintenance', label: 'Maintenance', money: true },
      { key: 'fuel', label: 'Fuel', money: true },
      { key: 'tyres', label: 'Tyres', money: true },
      { key: 'breakdown', label: 'Breakdown', money: true },
      { key: 'utilisationPct', label: 'Utilisation %' },
    ],
  },
  {
    key: 'compliance-expiry',
    label: 'Compliance expiry',
    description: 'Assets blocked, expiring within 30 days or clear, with missing/expired document detail.',
    endpoint: '/reports/compliance-expiry',
    filters: ['branch'],
    columns: [
      { key: 'registration', label: 'Asset' },
      { key: 'assetClass', label: 'Class' },
      { key: 'branchId', label: 'Branch' },
      { key: 'status', label: 'Status' },
      { key: 'enforced', label: 'Enforced' },
      { key: 'missing', label: 'Missing' },
      { key: 'expired', label: 'Expired' },
      { key: 'expiring', label: 'Expiring' },
    ],
  },
  {
    key: 'fuel-efficiency',
    label: 'Fuel efficiency',
    description: 'Full-to-full km/l, litres, fuel spend and last odometer per asset.',
    endpoint: '/reports/fuel-efficiency',
    filters: ['branch'],
    columns: [
      { key: 'registration', label: 'Asset' },
      { key: 'assetClass', label: 'Class' },
      { key: 'logs', label: 'Logs' },
      { key: 'totalDistanceKm', label: 'Distance (km)' },
      { key: 'totalLitres', label: 'Litres' },
      { key: 'kmPerLitre', label: 'km/l' },
      { key: 'fuelAmount', label: 'Fuel spend', money: true },
      { key: 'lastOdometer', label: 'Last odometer' },
    ],
  },
  {
    key: 'maintenance-cost',
    label: 'Maintenance cost',
    description: 'Work-order, fuel, tyre and breakdown cost per asset.',
    endpoint: '/reports/maintenance-cost',
    filters: ['dates', 'branch'],
    columns: [
      { key: 'registration', label: 'Asset' },
      { key: 'assetClass', label: 'Class' },
      { key: 'workOrders', label: 'Work orders' },
      { key: 'workOrderCost', label: 'Work-order cost', money: true },
      { key: 'maintenance', label: 'Servicing', money: true },
      { key: 'fuel', label: 'Fuel', money: true },
      { key: 'tyres', label: 'Tyres', money: true },
      { key: 'breakdown', label: 'Breakdown', money: true },
      { key: 'totalOperating', label: 'Total cost', money: true },
    ],
  },
  {
    key: 'driver-performance',
    label: 'Driver performance',
    description: 'Completed rides and extras handled.',
    endpoint: '/reports/driver-performance',
    filters: ['dates'],
    columns: [
      { key: 'driverName', label: 'Driver' },
      { key: 'rides', label: 'Rides' },
      { key: 'toll', label: 'Toll', money: true },
      { key: 'parking', label: 'Parking', money: true },
    ],
  },
  {
    key: 'customers',
    label: 'Customers',
    description: 'Customer base with search.',
    endpoint: '/reports/customers',
    filters: ['search'],
    columns: [
      { key: 'customerNumber', label: 'Customer' },
      { key: 'name', label: 'Name' },
      { key: 'phone', label: 'Phone' },
      { key: 'status', label: 'Status' },
    ],
  },
  {
    key: 'rewards',
    label: 'Rewards ledger',
    description: 'Every points movement.',
    endpoint: '/reports/rewards',
    filters: ['dates'],
    columns: [
      { key: 'customerId', label: 'Customer' },
      { key: 'type', label: 'Type' },
      { key: 'points', label: 'Points' },
    ],
  },
  {
    key: 'referrals',
    label: 'Referrals',
    description: 'Referral funnel states.',
    endpoint: '/reports/referrals',
    filters: ['status'],
    statusOptions: ['SignedUp', 'QualifyingBooking', 'Paid', 'RideCompleted', 'Rewarded'],
    columns: [
      { key: 'code', label: 'Code' },
      { key: 'status', label: 'Status' },
    ],
  },
  {
    key: 'gst-summary',
    label: 'GST summary',
    description: 'Monthly taxable value and CGST/SGST/IGST totals.',
    endpoint: '/reports/gst-summary',
    filters: ['dates', 'branch'],
    columns: [
      { key: '_id', label: 'Month' },
      { key: 'invoices', label: 'Invoices' },
      { key: 'taxable', label: 'Taxable', money: true },
      { key: 'cgst', label: 'CGST', money: true },
      { key: 'sgst', label: 'SGST', money: true },
      { key: 'igst', label: 'IGST', money: true },
      { key: 'total', label: 'Total', money: true },
    ],
  },
  {
    key: 'asset-class-utilization',
    label: 'Asset class operations',
    description:
      'Fleet availability, active bookings, completed trips, revenue and meter usage by asset class.',
    endpoint: '/reports/asset-class-utilization',
    filters: ['branch'],
    columns: [
      { key: 'assetClass', label: 'Asset class' },
      { key: 'meterLabel', label: 'Meter' },
      { key: 'total', label: 'Total' },
      { key: 'available', label: 'Available' },
      { key: 'onTrip', label: 'On trip' },
      { key: 'maintenance', label: 'Maintenance' },
      { key: 'activeBookings', label: 'Active bookings' },
      { key: 'completedTrips', label: 'Completed trips' },
      { key: 'revenue', label: 'Revenue', money: true },
      { key: 'usedUnits', label: 'Units used' },
      { key: 'extraUnits', label: 'Excess units' },
      { key: 'extraAmount', label: 'Excess amount', money: true },
      { key: 'utilizationPct', label: 'Utilisation %' },
    ],
  },
];

/** Phase 5 harden: cap exported rows at 5000. */
export const MAX_CSV_ROWS = 5000;

/** Phase 5 harden: neutralize CSV formula injection (=,+,-,@,TAB/CR) with a leading single quote. */
export function sanitizeCsvCell(v: string): string {
  if (/^[=+\-@\t\r]/.test(v)) return `'${v}`;
  return v;
}

export function toCsv(columns: { key: string; label: string }[], rows: unknown[]): string {
  const capped = rows.slice(0, MAX_CSV_ROWS);
  const esc = (v: string) => `"${sanitizeCsvCell(v).replace(/"/g, '""')}"`;
  const head = columns.map((c) => esc(c.label)).join(',');
  const lines = capped.map((r) =>
    columns
      .map((c) => esc(maskPiiCell(c.key, c.label, getCell(r, c.key))))
      .join(','),
  );
  return [head, ...lines].join('\n');
}
