export interface VehicleDoc {
  type: string;
  number?: string;
  expiry?: string;
  fileRef?: string;
}

export interface MaintenanceEntry {
  type: string;
  date?: string;
  km?: number;
  vendor?: string;
  cost?: number;
  notes?: string;
  nextServiceDate?: string;
  nextServiceKm?: number;
}

export interface Vehicle {
  _id: string;
  registrationNumber: string;
  branchId?: string;
  make?: string;
  model?: string;
  variant?: string;
  year?: number;
  color?: string;
  fuelType?: string;
  transmission?: string;
  seats?: number;
  luggageCapacity?: number;
  categoryId?: string;
  featureIds: string[];
  status: string;
  currentKm?: number;
  notes?: string;
  documents: VehicleDoc[];
  maintenance: MaintenanceEntry[];
}

export interface Paged<T> {
  success: boolean;
  data: T[];
  meta: { total: number; page: number; limit: number; pages: number };
}

export const VEHICLE_STATUSES = [
  'Available', 'Reserved', 'Assigned', 'On Trip', 'Maintenance', 'Inactive', 'Retired',
];

/** Admin-configurable feature catalogue (spec Phase 05). */
export const VEHICLE_FEATURES = [
  'AC', 'Bluetooth', 'GPS', 'WiFi', 'USB', 'Leather seats', 'Baby seat',
  'Wheelchair accessible', 'Sunroof', 'Dashcam',
];
