import { SuperadminService, computeSlaCredit, parseSlaUptime } from './superadmin.service';

describe('enterprise contract SLA credit', () => {
  it('defaults an invalid uptime to 99.9%', () => {
    expect(parseSlaUptime(undefined)).toBe(99.9);
    expect(parseSlaUptime('nonsense')).toBe(99.9);
    expect(parseSlaUptime('99.95%')).toBe(99.95);
  });

  it('returns zero credit when downtime is within the allowance', () => {
    const result = computeSlaCredit({
      contractValueINR: 1_000_000,
      totalMinutes: 525_600,
      downtimeMinutes: 400,
      slaUptime: '99.9%',
    });
    expect(result.allowedMinutes).toBeCloseTo(525.6, 1);
    expect(result.excessMinutes).toBe(0);
    expect(result.creditINR).toBe(0);
  });

  it('prorates credit for downtime above the allowance', () => {
    const result = computeSlaCredit({
      contractValueINR: 1_000_000,
      totalMinutes: 525_600,
      downtimeMinutes: 1_000,
      slaUptime: '99.9%',
    });
    expect(result.excessMinutes).toBeCloseTo(474.4, 1);
    expect(result.creditINR).toBeCloseTo(902.6, 0);
  });

  it('caps credit at the contract value', () => {
    const result = computeSlaCredit({
      contractValueINR: 50_000,
      totalMinutes: 1_000,
      downtimeMinutes: 10_000,
      slaUptime: '99.9%',
    });
    expect(result.creditINR).toBe(50_000);
    expect(result.uncappedINR).toBeGreaterThan(50_000);
  });
});

describe('contract renewal reminders', () => {
  function service(contracts: any[]) {
    const svc: any = Object.create(SuperadminService.prototype);
    svc.contractModel = {
      find: jest.fn(async () => contracts),
    };
    return svc;
  }

  it('records one reminder per contract per day and expires ended contracts', async () => {
    const due: any = {
      endDate: new Date(Date.now() + 5 * 86_400_000),
      renewalReminderDays: 30,
      reminders: [],
      status: 'active',
      save: jest.fn(async () => undefined),
    };
    const ended: any = {
      endDate: new Date(Date.now() - 86_400_000),
      renewalReminderDays: 30,
      reminders: [],
      status: 'active',
      save: jest.fn(async () => undefined),
    };
    const svc = service([due, ended]);
    const first = await svc.runContractRenewalReminders();
    expect(first).toMatchObject({ checked: 2, reminders: 1, expired: 1 });
    expect(due.reminders).toHaveLength(1);
    expect(ended.status).toBe('expired');

    const second = await svc.runContractRenewalReminders();
    expect(second.reminders).toBe(0);
    expect(due.reminders).toHaveLength(1);
  });

  it('issues one SLA credit note and updates the contract linkage', async () => {
    const contract: any = {
      _id: 'contract1',
      companyId: 'comp1',
      slaUptime: '99.9%',
      slaCreditINR: 0,
      linkedCreditNoteIds: [],
      save: jest.fn(async () => undefined),
    };
    const svc: any = service([]);
    svc.contractModel.findById = jest.fn(async () => contract);
    svc.previewContractSlaCredit = jest.fn(async () => ({
      creditINR: 500,
      excessMinutes: 120,
    }));
    svc.saasCreditNotes = { exists: jest.fn(async () => null) };
    svc.saasBilling = {
      issueCreditNote: jest.fn(async () => ({
        _id: 'note1',
        amount: 500,
        creditNoteNumber: 'CN-1',
      })),
    };
    svc.auditLog = { write: jest.fn(async () => undefined) };

    const result = await svc.issueContractSlaCredit(
      'contract1',
      'invoice1',
      'SLA credit',
      { sub: 'u1', email: 'platform@example.com' } as any,
    );

    expect(result.creditNote.creditNoteNumber).toBe('CN-1');
    expect(contract.slaCreditINR).toBe(500);
    expect(contract.linkedCreditNoteIds).toEqual(['note1']);
    expect(contract.slaCreditNoteId).toBe('note1');
    expect(contract.save).toHaveBeenCalled();
  });

  it('refuses a second SLA credit for the same invoice', async () => {
    const contract: any = {
      _id: 'contract1',
      companyId: 'comp1',
      save: jest.fn(async () => undefined),
    };
    const svc: any = service([]);
    svc.contractModel.findById = jest.fn(async () => contract);
    svc.previewContractSlaCredit = jest.fn(async () => ({ creditINR: 500, excessMinutes: 120 }));
    svc.saasCreditNotes = { exists: jest.fn(async () => ({ _id: 'note1' })) };

    await expect(
      svc.issueContractSlaCredit('contract1', 'invoice1', 'SLA credit', {
        sub: 'u1',
        email: 'platform@example.com',
      } as any),
    ).rejects.toThrow('already been issued');
  });
});
