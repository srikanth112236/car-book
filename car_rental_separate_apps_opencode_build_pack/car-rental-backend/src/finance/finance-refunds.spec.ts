import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { FinanceService } from './finance.service';

const user: any = {
  sub: 'u2',
  email: 'approver@example.com',
  companyId: 'comp1',
  branchIds: [],
  allBranches: true,
  permissions: [],
};

function refundRequest(overrides: Record<string, any> = {}): any {
  return {
    _id: 'r1',
    companyId: 'comp1',
    branchId: 'br1',
    paymentId: 'p1',
    refundNumber: 'RFD-000001',
    amount: 500,
    status: 'Approved',
    requestedBy: 'u1',
    attempts: 0,
    audit: [],
    save: jest.fn(async () => undefined),
    ...overrides,
  };
}

function finance(overrides: Record<string, any>) {
  const svc: any = Object.create(FinanceService.prototype);
  Object.assign(svc, {
    addRefundAudit: jest.fn(async (request: any, entry: any) => {
      request.audit.push(entry);
    }),
    audit: jest.fn(async () => undefined),
    auditLog: { write: jest.fn(async () => undefined) },
    events: { publish: jest.fn() },
    releaseAfterRefund: jest.fn(async () => undefined),
    applyRefundLedger: jest.fn(async () => ({ _id: 'refund-payment' })),
    ...overrides,
  });
  return svc;
}

function razorpayPayment() {
  // A Mongoose query is thenable AND has .lean(): callers use both forms.
  const payment = { _id: 'p1', provider: 'razorpay', providerReference: 'pay_123' };
  const query: any = Promise.resolve(payment);
  query.lean = () => Promise.resolve(payment);
  return { findOne: jest.fn(() => query) };
}

describe('Refund pipeline (S4)', () => {
  it('approveRefund forbids the requester from approving their own refund', async () => {
    const request = refundRequest({ status: 'PendingApproval', requestedBy: 'u2' });
    const svc = finance({ refundRequests: { findOne: jest.fn().mockResolvedValue(request) } });
    await expect(svc.approveRefund(user, 'r1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(request.status).toBe('PendingApproval');
  });

  it('approveRefund only accepts PendingApproval', async () => {
    const svc = finance({ refundRequests: { findOne: jest.fn().mockResolvedValue(refundRequest({ status: 'Completed' })) } });
    await expect(svc.approveRefund(user, 'r1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('executeRefund refuses a request that was not approved', async () => {
    const svc = finance({ refundRequests: { findOne: jest.fn().mockResolvedValue(refundRequest({ status: 'PendingApproval' })) } });
    await expect(svc.executeRefund(user, 'r1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('executeRefund requires a Razorpay payment with a provider reference', async () => {
    const request = refundRequest();
    const svc = finance({
      refundRequests: { findOne: jest.fn().mockResolvedValue(request) },
      payments: {
        findOne: jest.fn().mockResolvedValue({ _id: 'p1', provider: 'cash', providerReference: undefined }),
      },
    });
    await expect(svc.executeRefund(user, 'r1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('executeRefund posts the ledger once when the gateway processes it', async () => {
    const request = refundRequest();
    const finalRequest = { ...refundRequest({ status: 'Completed' }) };
    const svc = finance({
      refundRequests: {
        findOne: jest.fn().mockReturnValueOnce(request).mockReturnValueOnce({ lean: jest.fn().mockResolvedValue(finalRequest) }),
      },
      payments: razorpayPayment(),
      razorpay: { createRefund: jest.fn().mockResolvedValue({ id: 'rfnd_1', status: 'processed' }) },
    });

    const result = await svc.executeRefund(user, 'r1');

    expect(svc.razorpay.createRefund).toHaveBeenCalledWith(
      'pay_123',
      500,
      'RFD-000001',
      { refundRequestId: 'r1', paymentId: 'p1' },
      'refund-request:r1',
    );
    expect(request.providerRefundId).toBe('rfnd_1');
    expect(svc.applyRefundLedger).toHaveBeenCalledTimes(1);
    expect(svc.releaseAfterRefund).toHaveBeenCalledTimes(1);
    expect(result.refundPayment).toEqual({ _id: 'refund-payment' });
  });

  it('executeRefund keeps a pending gateway refund in Processing for later sync', async () => {
    const request = refundRequest();
    const svc = finance({
      refundRequests: { findOne: jest.fn().mockResolvedValue(request) },
      payments: razorpayPayment(),
      razorpay: { createRefund: jest.fn().mockResolvedValue({ id: 'rfnd_2', status: 'pending' }) },
    });
    const result = await svc.executeRefund(user, 'r1');
    expect(result.request.status).toBe('Processing');
    expect(svc.applyRefundLedger).not.toHaveBeenCalled();
    expect(request.providerRefundId).toBe('rfnd_2');
  });

  it('executeRefund marks gateway-failed refunds Failed and refuses to continue', async () => {
    const request = refundRequest();
    const svc = finance({
      refundRequests: { findOne: jest.fn().mockResolvedValue(request) },
      payments: razorpayPayment(),
      razorpay: { createRefund: jest.fn().mockResolvedValue({ id: 'rfnd_3', status: 'failed' }) },
    });
    await expect(svc.executeRefund(user, 'r1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(request.status).toBe('Failed');
  });

  it('executeRefund keeps a thrown gateway error retryable with lastError', async () => {
    const request = refundRequest();
    const svc = finance({
      refundRequests: { findOne: jest.fn().mockResolvedValue(request) },
      payments: razorpayPayment(),
      razorpay: { createRefund: jest.fn().mockRejectedValue(new Error('gateway down')) },
    });
    await expect(svc.executeRefund(user, 'r1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(request.status).toBe('Processing');
    expect(request.lastError).toContain('gateway down');
  });

  it('syncRefund requires a provider refund id', async () => {
    const svc = finance({
      refundRequests: { findOne: jest.fn().mockResolvedValue(refundRequest({ status: 'Processing', providerRefundId: undefined })) },
    });
    await expect(svc.syncRefund(user, 'r1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('syncRefund applies the ledger when the gateway reports processed', async () => {
    const request = refundRequest({ status: 'Processing', providerRefundId: 'rfnd_9' });
    const svc = finance({
      refundRequests: {
        findOne: jest.fn().mockReturnValueOnce(request).mockReturnValueOnce({ lean: jest.fn().mockResolvedValue({ _id: 'r1', status: 'Completed' }) }),
      },
      payments: razorpayPayment(),
      razorpay: { fetchRefund: jest.fn().mockResolvedValue({ id: 'rfnd_9', status: 'processed' }) },
    });
    const result = await svc.syncRefund(user, 'r1');
    expect(svc.applyRefundLedger).toHaveBeenCalledTimes(1);
    expect(result.refundPayment).toEqual({ _id: 'refund-payment' });
  });
});
