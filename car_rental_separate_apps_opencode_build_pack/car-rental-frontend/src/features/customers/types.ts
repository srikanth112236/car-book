export interface Customer {
  _id: string;
  customerNumber: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  notes?: string;
  tags: string[];
  status: string;
  rewardAccountId?: string;
  referralCode?: string;
  createdAt: string;
}

export interface Paged<T> {
  success: boolean;
  data: T[];
  meta: { total: number; page: number; limit: number; pages: number };
}
