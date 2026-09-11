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
  const lines = capped.map((r) => columns.map((c) => esc(getCell(r, c.key))).join(','));
  return [head, ...lines].join('\n');
}
