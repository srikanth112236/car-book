export interface BlogPost {
  _id: string;
  companyId: string;
  title: string;
  slug: string;
  excerpt?: string;
  content: string;
  coverImage?: string;
  category?: string;
  tags?: string[];
  author?: string;
  status: 'draft' | 'published';
  publishedAt?: string;
  readMinutes?: number;
  featured?: boolean;
  seoTitle?: string;
  seoDescription?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface PricingPlan {
  _id: string;
  companyId: string;
  name: string;
  slug: string;
  description: string;
  price: number;
  period: string;
  features: string[];
  ctaLabel: string;
  ctaHref: string;
  featured: boolean;
  active: boolean;
  order: number;
  badge?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface NewsletterSubscriber {
  _id: string;
  companyId: string;
  email: string;
  source: string;
  status: string;
  consent: boolean;
  createdAt?: string;
}

export interface CaasPlan {
  _id: string;
  companyId: string;
  name: string;
  slug: string;
  description: string;
  monthlyPrice: number;
  termMonths: number;
  kmPerMonth: number;
  deposit: number;
  features: string[];
  vehicleClass: string;
  badge?: string;
  featured: boolean;
  active: boolean;
  order: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ContentList<T> {
  success: boolean;
  data: T[];
  meta?: { total: number; page?: number; limit?: number };
}

export interface ContentItem<T> {
  success: boolean;
  data: T;
}
