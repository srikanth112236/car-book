export type LeadStatus =
  | 'New'
  | 'Contacted'
  | 'Qualified'
  | 'Quote Sent'
  | 'Negotiation'
  | 'Confirmed'
  | 'Lost'
  | 'Cancelled';

export const LEAD_STATUSES: LeadStatus[] = [
  'New',
  'Contacted',
  'Qualified',
  'Quote Sent',
  'Negotiation',
  'Confirmed',
  'Lost',
  'Cancelled',
];

export const PIPELINE_COLUMNS: LeadStatus[] = [
  'New',
  'Contacted',
  'Qualified',
  'Quote Sent',
  'Negotiation',
  'Confirmed',
  'Lost',
  'Cancelled',
];

/**
 * UX-only mirror of the backend lead state machine.
 * Backend remains authoritative and rejects anything invalid.
 */
export const LEAD_TRANSITIONS: Record<string, string[]> = {
  New: ['Contacted', 'Lost', 'Cancelled'],
  Contacted: ['Qualified', 'Lost', 'Cancelled', 'New'],
  Qualified: ['Quote Sent', 'Negotiation', 'Lost', 'Cancelled'],
  'Quote Sent': ['Negotiation', 'Confirmed', 'Lost', 'Cancelled'],
  Negotiation: ['Confirmed', 'Quote Sent', 'Lost', 'Cancelled'],
  Confirmed: ['Lost', 'Cancelled'],
  Lost: ['New', 'Cancelled'],
  Cancelled: ['New'],
};

export function nextLeadStatuses(status: string): string[] {
  return LEAD_TRANSITIONS[status] ?? [];
}

export interface Lead {
  _id: string;
  leadNumber: string;
  source: string;
  customerId?: string;
  name: string;
  phone: string;
  email?: string;
  pickup?: string;
  drop?: string;
  travelDate?: string;
  pickupTime?: string;
  passengers?: number;
  vehicleCategory?: string;
  tripType?: string;
  estimatedValue?: number;
  priority: string;
  status: LeadStatus;
  assignedUserId?: string;
  assignedUser?: { _id: string; name: string; email?: string; phone?: string; role?: string };
  tags: string[];
  notes?: string;
  nextFollowUpAt?: string;
  branchId?: string;
  createdAt: string;
  score?: number;
  scoreGrade?: 'Hot' | 'Warm' | 'Cold';
  scoreBreakdown?: Record<string, number>;
}

export interface LeadTimelineEntry {
  _id: string;
  type: string;
  message?: string;
  createdBy?: string;
  createdAt: string;
}

export interface LeadDetail extends Lead {
  timeline: LeadTimelineEntry[];
}

export type FollowUpOutcome =
  | 'connected'
  | 'no-answer'
  | 'busy'
  | 'call-back'
  | 'quote-requested'
  | 'negotiation'
  | 'confirmed'
  | 'lost'
  | 'wrong-number'
  | 'other';

export const FOLLOWUP_OUTCOME_LABELS: Record<FollowUpOutcome, string> = {
  connected: 'Connected — spoke with customer',
  'no-answer': 'No answer',
  busy: 'Busy — asked to call later',
  'call-back': 'Call back scheduled',
  'quote-requested': 'Quote requested',
  negotiation: 'In negotiation',
  confirmed: 'Confirmed — ready to book',
  lost: 'Lost — not interested',
  'wrong-number': 'Wrong number',
  other: 'Other (see note)',
};

export interface FollowUp {
  _id: string;
  leadId: string;
  lead?: {
    _id?: string;
    leadNumber?: string;
    name?: string;
    phone?: string;
    email?: string;
    status?: string;
    priority?: string;
    estimatedValue?: number;
    vehicleCategory?: string;
    tripType?: string;
    pickup?: string;
    drop?: string;
  } | null;
  customerId?: string;
  assignedUserId?: string;
  branchId?: string;
  dueAt: string;
  status: string;
  note?: string;
  outcome?: FollowUpOutcome | string;
  resultNote?: string;
  completedAt?: string;
  completedBy?: string;
}

export type FollowUpBucket = 'overdue' | 'today' | 'upcoming';

export interface FollowUpBoardLead {
  _id: string;
  leadNumber: string;
  name: string;
  phone: string;
  status: string;
  priority: string;
  pickup?: string;
  drop?: string;
  branchId?: string;
  assignedUserId?: string;
  nextFollowUpAt?: string;
  lastContactedAt?: string;
}

export interface FollowUpBoardItem extends FollowUp {
  bucket: FollowUpBucket;
  attemptCount: number;
  completedCount: number;
  lead: FollowUpBoardLead | null;
}

export interface FollowUpBoard {
  summary: { overdue: number; today: number; upcoming: number; completedToday: number; total: number };
  items: FollowUpBoardItem[];
}

export interface CompleteFollowUpInput {
  outcome?: FollowUpOutcome | string;
  note?: string;
  nextDueAt?: string;
  moveToStatus?: string;
}

export interface Paged<T> {
  success: boolean;
  data: T[];
  meta: { total: number; page: number; limit: number; pages: number };
}

export interface LeadFilters {
  search?: string;
  status?: string;
  source?: string;
  assignedUserId?: string;
  branchId?: string;
  priority?: string;
  page: number;
}
