export interface DriverDoc {
  type?: string;
  number?: string;
  expiry?: string;
  fileRef?: string;
}

export interface Driver {
  _id: string;
  companyId?: string;
  branchId?: string;
  branchIds: string[];
  city?: string;
  location?: string;
  hub?: string;

  name: string;
  phone: string;
  email?: string;
  dob?: string;
  gender?: string;
  address?: string;
  photo?: string;

  emergencyContactName?: string;
  emergencyContactPhone?: string;

  licenseNumber?: string;
  licenseType?: string;
  licenseExpiry?: string;
  drivingExperienceYears?: number;
  preferredShift?: string;
  shiftStart?: string;
  shiftEnd?: string;
  maxDutyHours?: number;

  aadhaarNumber?: string;
  policeVerificationStatus?: string;
  policeVerificationRef?: string;
  backgroundCheckStatus?: string;
  documentReviewStatus?: 'pending' | 'approved' | 'rejected';
  documentReviewNote?: string;
  documentReviewedBy?: string;
  documentReviewedAt?: string;

  status: string;
  availability?: boolean;
  rating?: number;

  payStructure?: string;
  baseSalary?: number;
  hourlyRate?: number;
  bankAccountNumber?: string;
  ifscCode?: string;

  notes?: string;
  documents: DriverDoc[];
  createdAt?: string;
  updatedAt?: string;
}

export const DRIVER_STATUSES = ['Available', 'On Duty', 'Assigned', 'Off Duty', 'On Leave', 'Inactive'];

