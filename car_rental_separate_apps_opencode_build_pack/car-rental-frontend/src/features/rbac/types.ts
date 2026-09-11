export interface StaffMember {
  _id: string;
  name: string;
  email: string;
  phone: string;
  status: 'active' | 'inactive' | 'suspended';
  roleIds: string[];
  branchIds: string[];
  branchId?: string;
  allBranches: boolean;
  lastLoginAt?: string;
}

export interface Role {
  _id: string;
  name: string;
  description?: string;
  permissions: string[];
  isSystem?: boolean;
}

export interface Paged<T> {
  success: boolean;
  data: T[];
  meta: { total: number; page: number; limit: number; pages: number };
}
