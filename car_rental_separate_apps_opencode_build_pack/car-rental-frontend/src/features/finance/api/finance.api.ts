import { api } from '@/lib/api-client';
import type { Discount, Invoice, Offer, Paged, Payment, RefundRequest } from '@/features/finance/types';

export const paymentsApi = {
  list: (page: number, status = '', branchQuery = '') => {
    const p = new URLSearchParams({ page: String(page), limit: '20' });
    if (status) p.set('status', status);
    if (branchQuery) {
      // branchQuery already contains ?branchId=xxx or &branchId=xxx
      const branchParam = branchQuery.startsWith('&') ? branchQuery.slice(1) : branchQuery;
      p.set('branchId', branchParam.replace('branchId=', ''));
    }
    return api<Paged<Payment>>(`/payments?${p.toString()}`);
  },
  get: (id: string) => api<Payment>(`/payments/${id}`),
  record: (input: {
    bookingId: string;
    customerId?: string;
    amount: number;
    method: string;
    idempotencyKey?: string;
    providerReference?: string;
    notes?: string;
    proofUrl?: string;
    receiptUrl?: string;
  }) => api<Payment>('/payments', { method: 'POST', body: input }),
  refund: (id: string, amount?: number, reason?: string, idempotencyKey?: string) =>
    api<RefundRequest>(`/payments/${id}/refunds`, { method: 'POST', body: { amount, reason, idempotencyKey } }),
};

export const refundsApi = {
  list: (params: { paymentId?: string; bookingId?: string; status?: string; page?: number; limit?: number } = {}) => {
    const p = new URLSearchParams();
    if (params.paymentId) p.set('paymentId', params.paymentId);
    if (params.bookingId) p.set('bookingId', params.bookingId);
    if (params.status) p.set('status', params.status);
    p.set('page', String(params.page ?? 1));
    p.set('limit', String(params.limit ?? 50));
    return api<Paged<RefundRequest>>(`/refunds?${p.toString()}`);
  },
  get: (id: string) => api<RefundRequest>(`/refunds/${id}`),
  approve: (id: string) => api<RefundRequest>(`/refunds/${id}/approve`, { method: 'POST' }),
  reject: (id: string, reason?: string) =>
    api<RefundRequest>(`/refunds/${id}/reject`, { method: 'POST', body: { reason } }),
  execute: (id: string) =>
    api<{ request: RefundRequest; refundPayment?: Payment }>(`/refunds/${id}/execute`, { method: 'POST' }),
  sync: (id: string) =>
    api<{ request: RefundRequest; refundPayment?: Payment }>(`/refunds/${id}/sync`, { method: 'POST' }),
};

export const invoicesApi = {
  list: (page: number, branchQuery = '') => {
    const p = new URLSearchParams({ page: String(page), limit: '20' });
    if (branchQuery) {
      const branchParam = branchQuery.startsWith('&') ? branchQuery.slice(1) : branchQuery;
      p.set('branchId', branchParam.replace('branchId=', ''));
    }
    return api<Paged<Invoice>>(`/invoices?${p.toString()}`);
  },
  get: (id: string) => api<Invoice>(`/invoices/${id}`),
  byBooking: (bookingId: string) =>
    api<{ success: boolean; data: Invoice[] }>(`/invoices?bookingId=${bookingId}&limit=5`).then((r) => r.data[0]),
  generate: (bookingId: string) => api<Invoice>(`/invoices/from-booking/${bookingId}`, { method: 'POST' }),
};

export const discountsApi = {
  list: (branchQuery = '') => {
    const url = `/discounts${branchQuery ? branchQuery : ''}`;
    return api<Discount[]>(url);
  },
  create: (input: Partial<Discount>) => api<Discount>('/discounts', { method: 'POST', body: input }),
};

export const offersApi = {
  list: (branchQuery = '') => {
    const base = '/offers?active=false';
    const url = branchQuery ? `${base}${branchQuery.startsWith('&') ? branchQuery : `&${branchQuery}`}` : base;
    return api<Offer[]>(url);
  },
  create: (input: Partial<Offer>) => api<Offer>('/offers', { method: 'POST', body: input }),
  setStatus: (id: string, status: string) => api<Offer>(`/offers/${id}`, { method: 'PATCH', body: { status } }),
};
