import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { createInMemoryModel } from '../rides/ride-test.models';
import { MalwareScannerService } from '../../uploads/malware-scanner.service';
import { RideSupportService } from './ride-support.service';
import { RIDE_SUPPORT_AUDIT_ACTIONS } from './ride-support.service';

const NOW = new Date('2026-12-23T07:00:00.000Z');
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_ENABLED: 'true',
  RIDES_SUPPORT_SLA_ENABLED: 'true',
  RIDE_SUPPORT_SLA_FIRST_RESPONSE_MIN: '60',
  RIDE_SUPPORT_SLA_RESOLUTION_MIN: '1440',
  RIDE_SUPPORT_SLA_PAUSE_POLICY: 'waiting_on_customer',
  RIDE_SUPPORT_AUTO_ESCALATE_ON_BREACH: 'false',
  RIDE_SUPPORT_SLA_TICK_INTERVAL_MS: '60000',
  RIDE_SUPPORT_ATTACHMENT_MAX_BYTES: '2048',
  RIDE_SUPPORT_ATTACHMENTS_PER_MESSAGE: '2',
  RIDE_SUPPORT_MAX_TOTAL_ATTACHMENTS: '3',
  RIDE_SUPPORT_ATTACHMENT_URL_TTL_SEC: '900',
};
const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const CUSTOMER_A = { companyId: 'comp_a', customerId: 'cust_a' } as any;
const CUSTOMER_A2 = { companyId: 'comp_a', customerId: 'cust_a2' } as any;
const CUSTOMER_B = { companyId: 'comp_b', customerId: 'cust_b' } as any;
const RIDER_A = { companyId: 'comp_a', riderId: 'rider_a' } as any;
const ADMIN_A = {
  companyId: 'comp_a',
  sub: 'admin_a',
  email: 'agent@comp-a.test',
  role: 'TENANT_ADMIN',
  permissions: ['rides.support.manage'],
} as any;
const ADMIN_B = {
  companyId: 'comp_b',
  sub: 'admin_b',
  email: 'agent@comp-b.test',
  role: 'TENANT_ADMIN',
  permissions: ['rides.support.manage'],
} as any;
const SUPERADMIN = {
  companyId: 'platform',
  sub: 'super_1',
  email: 'super@wheelhouse.test',
  role: 'SUPERADMIN',
  isPlatformSuperAdmin: true,
  permissions: ['*'],
} as any;

function setup(storageOverrides: Record<string, any> = {}) {
  const tickets = createInMemoryModel({
    name: 'ride_support_tickets',
    unique: [{ name: 'ux_ride_support_tickets_ticket_id', fields: ['ticketId'] }],
  });
  const rides = createInMemoryModel({
    name: 'rides',
    unique: [{ name: 'ux_rides_ride_id', fields: ['rideId'] }],
  });
  let fileSeq = 0;
  const storage: any = {
    savePrivate: jest.fn(
      async (buffer: Buffer, originalName: string, mime: string, category: string, ttl: number, companyId: string) => ({
        fileRef: `private/support/${++fileSeq}-${originalName}`,
        url: `/api/v1/media/private/support/${fileSeq}-${originalName}`,
        mime,
        size: buffer.length,
        originalName,
        category,
        ttl,
        companyId,
      }),
    ),
    signedPrivateUrl: jest.fn(
      (fileRef: string, exp: number, companyId?: string) =>
        `/api/v1/media/private/${fileRef}?exp=${exp}&cid=${companyId ?? ''}`,
    ),
    deleteFile: jest.fn(async (_ref?: string) => undefined),
    ...storageOverrides,
  };
  const scanner = new MalwareScannerService();
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const service = new RideSupportService(
    tickets.model as any,
    rides.model as any,
    scanner,
    storage,
    audit as any,
  );
  return { tickets, rides, storage, scanner, audit, service };
}

type Harness = ReturnType<typeof setup>;

async function seedRide(
  h: Harness,
  overrides: Record<string, any> = {},
): Promise<any> {
  return h.rides.model.create({
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_a',
    status: 'completed',
    assignment: { riderId: 'rider_a' },
    ...overrides,
  });
}

async function errorOf(promise: Promise<any>) {
  try {
    await promise;
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? (error.getResponse() as any) : error,
      name: error?.constructor?.name,
    };
  }
  throw new Error('Expected promise to reject');
}

function ticketDto(overrides: Record<string, any> = {}) {
  return {
    subject: 'Captain did not arrive on time',
    description: 'Ride was delayed by 20 minutes near pickup.',
    category: 'ride',
    priority: 'medium',
    ...overrides,
  };
}

describe('RideSupportService (P2.4 support SLA & ticketing)', () => {
  it('creates requester tickets with SLA due dates/audit, enforces ownership and optional ride validation', async () => {
    const h = setup();
    await seedRide(h);
    const created = await h.service.createTicket(
      'customer',
      CUSTOMER_A,
      ticketDto({ priority: 'high', rideId: 'rd_1' }),
      { now: NOW, env: ENV },
    );
    expect(created).toMatchObject({
      requesterType: 'customer',
      requesterId: 'cust_a',
      customerId: 'cust_a',
      rideId: 'rd_1',
      subject: 'Captain did not arrive on time',
      category: 'ride',
      priority: 'high',
      status: 'open',
      firstResponseDueAt: new Date(NOW.getTime() + 30 * 60_000).toISOString(),
      resolutionDueAt: new Date(NOW.getTime() + 720 * 60_000).toISOString(),
      slaDueAt: new Date(NOW.getTime() + 30 * 60_000).toISOString(),
      slaPaused: false,
      slaBreached: false,
      firstResponseBreached: false,
      resolutionBreached: false,
      escalationLevel: 0,
      reopenedCount: 0,
      messageCount: 1,
      attachmentCount: 0,
      sla: {
        state: 'on_track',
        paused: false,
        breached: false,
        remainingMs: 30 * 60_000,
      },
    });
    expect(created.ticketId).toMatch(/^rst_/);
    expect(created.messages).toHaveLength(1);
    expect(created.messages[0]).toMatchObject({
      senderType: 'customer',
      senderId: 'cust_a',
      text: 'Ride was delayed by 20 minutes near pickup.',
      attachments: [],
    });
    expect(created.events.map((event: any) => event.type)).toEqual(['created']);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        actorId: 'cust_a',
        action: RIDE_SUPPORT_AUDIT_ACTIONS.created,
        entityId: created.ticketId,
      }),
    );

    const mine = await h.service.listMyTickets('customer', CUSTOMER_A, {}, { now: NOW, env: ENV });
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ ticketId: created.ticketId, messageCount: 1 });
    expect(
      await h.service.listMyTickets('customer', CUSTOMER_A2, {}, { now: NOW, env: ENV }),
    ).toEqual([]);
    expect(
      await h.service.listMyTickets('rider', RIDER_A, {}, { now: NOW, env: ENV }),
    ).toEqual([]);
    const detail = await h.service.getMyTicket('customer', CUSTOMER_A, created.ticketId, {
      now: NOW,
      env: ENV,
    });
    expect(detail.ticketId).toBe(created.ticketId);
    const denied = await errorOf(
      h.service.getMyTicket('customer', CUSTOMER_A2, created.ticketId, { now: NOW, env: ENV }),
    );
    expect(denied.status).toBe(404);
    expect(denied.body.code).toBe('RIDE_SUPPORT_TICKET_NOT_FOUND');
    const crossType = await errorOf(
      h.service.getMyTicket('rider', RIDER_A, created.ticketId, { now: NOW, env: ENV }),
    );
    expect(crossType.status).toBe(404);

    const riderTicket = await h.service.createTicket(
      'rider',
      RIDER_A,
      ticketDto({ category: 'payment', rideId: 'rd_1', priority: 'urgent' }),
      { now: NOW, env: ENV },
    );
    expect(riderTicket).toMatchObject({
      requesterType: 'rider',
      requesterId: 'rider_a',
      riderId: 'rider_a',
      priority: 'urgent',
      rideId: 'rd_1',
      firstResponseDueAt: new Date(NOW.getTime() + 15 * 60_000).toISOString(),
    });
    const wrongRide = await errorOf(
      h.service.createTicket(
        'customer',
        CUSTOMER_A2,
        ticketDto({ rideId: 'rd_1' }),
        { now: NOW, env: ENV },
      ),
    );
    expect(wrongRide.status).toBe(404);
    expect(wrongRide.body.code).toBe('RIDE_SUPPORT_RIDE_NOT_FOUND');
    const badCategory = await errorOf(
      h.service.createTicket('customer', CUSTOMER_A, ticketDto({ category: 'nope' }), {
        now: NOW,
        env: ENV,
      }),
    );
    expect(badCategory.status).toBe(400);
    expect(badCategory.body).toMatchObject({ code: 'RIDE_SUPPORT_INVALID', reasonCode: 'INVALID_CATEGORY' });
    const shortSubject = await errorOf(
      h.service.createTicket('customer', CUSTOMER_A, ticketDto({ subject: 'no' }), {
        now: NOW,
        env: ENV,
      }),
    );
    expect(shortSubject.status).toBe(400);
  });

  it('pauses SLA while waiting on customer per policy and resumes with due-date shift on customer response', async () => {
    const h = setup();
    const created = await h.service.createTicket('customer', CUSTOMER_A, ticketDto(), {
      now: NOW,
      env: ENV,
    });
    const staffReplyAt = new Date(NOW.getTime() + 10 * 60_000);
    const waiting = await h.service.addStaffMessage(
      ADMIN_A,
      created.ticketId,
      { text: 'Please share a photo of the receipt.', requestCustomerInfo: true },
      { now: staffReplyAt, env: ENV },
    );
    expect(waiting).toMatchObject({
      status: 'waiting_on_customer',
      firstRespondedAt: staffReplyAt.toISOString(),
      firstResponseBreached: false,
      slaPaused: true,
      slaPausedAt: staffReplyAt.toISOString(),
      slaPausedTotalMs: 0,
    });
    expect(waiting.sla).toMatchObject({ paused: true, state: 'paused' });
    expect(waiting.messages).toHaveLength(2);
    expect(waiting.messages[1]).toMatchObject({ senderType: 'support', senderId: 'admin_a' });
    expect(waiting.events.map((e: any) => e.type)).toEqual(
      expect.arrayContaining(['first_response', 'staff_message', 'sla_paused', 'status_changed']),
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: RIDE_SUPPORT_AUDIT_ACTIONS.firstResponse,
        actorId: 'admin_a',
      }),
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: RIDE_SUPPORT_AUDIT_ACTIONS.slaPaused,
        after: expect.objectContaining({ policy: 'waiting_on_customer' }),
      }),
    );

    // Paused tickets are not marked breached by the sweep.
    const pausedSweep = await h.service.runSlaSweep(new Date(NOW.getTime() + 30 * 3_600_000), ENV);
    expect(pausedSweep).toMatchObject({ breached: 0, escalated: 0 });

    const responseAt = new Date(NOW.getTime() + 2 * 3_600_000);
    const resumed = await h.service.addMyMessage(
      'customer',
      CUSTOMER_A,
      created.ticketId,
      { text: 'Receipt attached in chat.' },
      { now: responseAt, env: ENV },
    );
    expect(resumed).toMatchObject({
      status: 'open',
      slaPaused: false,
      slaPausedTotalMs: 2 * 3_600_000 - 10 * 60_000,
      resolutionDueAt: new Date(
        NOW.getTime() + 1440 * 60_000 + (responseAt.getTime() - staffReplyAt.getTime()),
      ).toISOString(),
    });
    expect(resumed.slaPausedAt).toBeUndefined();
    expect(resumed.messages).toHaveLength(3);
    expect(resumed.messages[2]).toMatchObject({ senderType: 'customer', text: 'Receipt attached in chat.' });
    expect(resumed.events.map((e: any) => e.type)).toEqual(
      expect.arrayContaining(['requester_message', 'sla_resumed', 'status_changed']),
    );
    expect(resumed.sla).toMatchObject({
      paused: false,
      state: 'on_track',
    });

    // Pause policy none: still moves to waiting_on_customer but never pauses SLA.
    const h2 = setup();
    const created2 = await h2.service.createTicket('customer', CUSTOMER_A, ticketDto(), {
      now: NOW,
      env: ENV,
    });
    const noPauseEnv = { ...ENV, RIDE_SUPPORT_SLA_PAUSE_POLICY: 'none' };
    const waiting2 = await h2.service.addStaffMessage(
      ADMIN_A,
      created2.ticketId,
      { text: 'Need more info', requestCustomerInfo: true },
      { now: NOW, env: noPauseEnv },
    );
    expect(waiting2).toMatchObject({ status: 'waiting_on_customer', slaPaused: false });
    expect(waiting2.events.some((e: any) => e.type === 'sla_paused')).toBe(false);
    expect(h2.storage.savePrivate).not.toHaveBeenCalled();
  });

  it('handles admin assignment/priority/status updates, first response, resolution, escalation and locked transitions', async () => {
    const h = setup();
    const created = await h.service.createTicket('customer', CUSTOMER_A, ticketDto(), {
      now: NOW,
      env: ENV,
    });
    const assigned = await h.service.updateTicket(
      ADMIN_A,
      created.ticketId,
      { assignee: 'agent_priya', priority: 'urgent', status: 'in_progress' },
      { now: new Date(NOW.getTime() + 5 * 60_000), env: ENV },
    );
    expect(assigned).toMatchObject({
      status: 'in_progress',
      priority: 'urgent',
      assignee: 'agent_priya',
      assignedAt: new Date(NOW.getTime() + 5 * 60_000).toISOString(),
      firstRespondedAt: new Date(NOW.getTime() + 5 * 60_000).toISOString(),
      firstResponseBreached: false,
    });
    expect(assigned.resolutionDueAt).toBe(
      new Date(NOW.getTime() + 5 * 60_000 + 360 * 60_000).toISOString(),
    );
    expect(assigned.events.map((e: any) => e.type)).toEqual(
      expect.arrayContaining(['assigned', 'priority_changed', 'first_response', 'status_changed']),
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: RIDE_SUPPORT_AUDIT_ACTIONS.assigned, actorId: 'admin_a' }),
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: RIDE_SUPPORT_AUDIT_ACTIONS.priorityChanged }),
    );

    const waiting = await h.service.updateTicket(
      ADMIN_A,
      created.ticketId,
      { status: 'waiting_on_customer' },
      { now: new Date(NOW.getTime() + 10 * 60_000), env: ENV },
    );
    expect(waiting).toMatchObject({ status: 'waiting_on_customer', slaPaused: true });
    const pausedAtValue = new Date((waiting.slaPausedAt as any) ?? NOW).getTime();
    const resolved = await h.service.updateTicket(
      ADMIN_A,
      created.ticketId,
      { status: 'resolved' },
      { now: new Date(NOW.getTime() + 70 * 60_000), env: ENV },
    );
    expect(resolved).toMatchObject({
      status: 'resolved',
      slaPaused: false,
      resolvedAt: new Date(NOW.getTime() + 70 * 60_000).toISOString(),
      resolutionBreached: false,
    });
    expect(resolved.slaPausedTotalMs).toBe(Math.max(0, NOW.getTime() + 70 * 60_000 - pausedAtValue));
    expect(resolved.events.map((e: any) => e.type)).toEqual(
      expect.arrayContaining(['sla_resumed', 'resolution']),
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: RIDE_SUPPORT_AUDIT_ACTIONS.resolution, actorId: 'admin_a' }),
    );

    const cannotEscalate = await errorOf(
      h.service.escalateTicket(ADMIN_A, created.ticketId, { reason: 'Need senior review' }, { now: NOW, env: ENV }),
    );
    expect(cannotEscalate.status).toBe(409);
    expect(cannotEscalate.body).toMatchObject({
      code: 'RIDE_SUPPORT_INVALID_TRANSITION',
      reasonCode: 'TICKET_ALREADY_RESOLVED',
    });

    const closed = await h.service.updateTicket(
      ADMIN_A,
      created.ticketId,
      { status: 'closed' },
      { now: new Date(NOW.getTime() + 75 * 60_000), env: ENV },
    );
    expect(closed).toMatchObject({ status: 'closed' });
    expect(closed.closedAt).toBeTruthy();
    const closedTransition = await errorOf(
      h.service.updateTicket(
        ADMIN_A,
        created.ticketId,
        { status: 'open' },
        { now: NOW, env: ENV },
      ),
    );
    expect(closedTransition.status).toBe(409);
    expect(closedTransition.body).toMatchObject({ reasonCode: 'TICKET_CLOSED' });
    const closedMessage = await errorOf(
      h.service.addMyMessage('customer', CUSTOMER_A, created.ticketId, { text: 'hello' }, { now: NOW, env: ENV }),
    );
    expect(closedMessage.status).toBe(409);
    expect(closedMessage.body.code).toBe('RIDE_SUPPORT_TICKET_CLOSED');

    // Escalation ladder and paused SLA resume.
    const h2 = setup();
    const t2 = await h2.service.createTicket('customer', CUSTOMER_A, ticketDto(), { now: NOW, env: ENV });
    const wait2 = await h2.service.addStaffMessage(
      ADMIN_A,
      t2.ticketId,
      { text: 'Please confirm your drop location', requestCustomerInfo: true },
      { now: NOW, env: ENV },
    );
    expect(wait2.slaPaused).toBe(true);
    const esc1 = await h2.service.escalateTicket(
      ADMIN_A,
      t2.ticketId,
      { reason: 'Customer impact requires senior support' },
      { now: new Date(NOW.getTime() + 5 * 60_000), env: ENV },
    );
    expect(esc1).toMatchObject({
      status: 'escalated',
      escalationLevel: 1,
      escalatedBy: 'admin_a',
      escalationReason: 'Customer impact requires senior support',
      slaPaused: false,
    });
    expect(esc1.events.map((e: any) => e.type)).toEqual(
      expect.arrayContaining(['sla_resumed', 'escalated', 'status_changed']),
    );
    const esc2 = await h2.service.escalateTicket(
      ADMIN_A,
      t2.ticketId,
      { reason: 'Still blocked' },
      { now: new Date(NOW.getTime() + 6 * 60_000), env: ENV },
    );
    expect(esc2.escalationLevel).toBe(2);
    const unassigned = await h2.service.updateTicket(
      ADMIN_A,
      t2.ticketId,
      { assignee: null },
      { now: new Date(NOW.getTime() + 7 * 60_000), env: ENV },
    );
    expect(unassigned.assignee).toBeUndefined();
    const queue = await h2.service.listAdminTickets(ADMIN_A, { assignee: 'unassigned' }, { now: NOW, env: ENV });
    expect(queue.map((t: any) => t.ticketId)).toContain(t2.ticketId);
  });

  it('validates/scans/limits attachments, stores privately and serves signed URLs without persisting bytes', async () => {
    const h = setup();
    const created = await h.service.createTicket(
      'customer',
      CUSTOMER_A,
      ticketDto({
        attachments: [{ fileName: 'proof.png', mimeType: 'image/png', dataBase64: PNG_1X1_BASE64 }],
      }),
      { now: NOW, env: ENV },
    );
    expect(created.attachmentCount).toBe(1);
    expect(created.messages[0].attachments).toHaveLength(1);
    expect(created.messages[0].attachments[0]).toMatchObject({
      fileName: 'proof.png',
      mimeType: 'image/png',
      scanStatus: 'clean',
      uploadedByType: 'customer',
    });
    expect(created.messages[0].attachments[0].url).toContain('/api/v1/media/private/private/support/');
    expect(created.messages[0].attachments[0].url).toContain('cid=comp_a');
    expect(h.storage.savePrivate).toHaveBeenCalledWith(
      expect.any(Buffer),
      'proof.png',
      'image/png',
      'support',
      900,
      'comp_a',
    );
    expect(JSON.stringify(h.tickets.rows)).not.toContain(PNG_1X1_BASE64);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: RIDE_SUPPORT_AUDIT_ACTIONS.attachmentAdded }),
    );

    // Staff reply attachments are scanned and stored under support as well.
    const replied = await h.service.addStaffMessage(
      ADMIN_A,
      created.ticketId,
      {
        text: 'Received',
        attachments: [{ fileName: 'receipt.png', mimeType: 'image/png', dataBase64: PNG_1X1_BASE64 }],
      },
      { now: new Date(NOW.getTime() + 60_000), env: ENV },
    );
    expect(replied.attachmentCount).toBe(2);
    expect(replied.messages[1].attachments[0]).toMatchObject({
      uploadedByType: 'support',
      fileName: 'receipt.png',
    });

    const tooLargePng = await errorOf(
      h.service.createTicket(
        'customer',
        CUSTOMER_A,
        ticketDto({
          attachments: [
            {
              fileName: 'big.png',
              mimeType: 'image/png',
              dataBase64: Buffer.concat([
                Buffer.from(PNG_1X1_BASE64, 'base64'),
                Buffer.alloc(70 * 1024),
              ]).toString('base64'),
            },
          ],
        }),
        { now: NOW, env: ENV },
      ),
    );
    expect(tooLargePng.status).toBe(400);
    expect(tooLargePng.body.code).toBe('RIDE_SUPPORT_ATTACHMENT_TOO_LARGE');

    const badType = await errorOf(
      h.service.createTicket(
        'customer',
        CUSTOMER_A,
        ticketDto({
          attachments: [{ fileName: 'anim.gif', mimeType: 'image/gif', dataBase64: PNG_1X1_BASE64 }],
        }),
        { now: NOW, env: ENV },
      ),
    );
    expect(badType.status).toBe(400);
    expect(badType.body.code).toBe('RIDE_SUPPORT_ATTACHMENT_TYPE_UNSUPPORTED');

    const eicarPdf = Buffer.from('%PDF-1.4\nEICAR-STANDARD-ANTIVIRUS-TEST-FILE\n').toString('base64');
    const infected = await errorOf(
      h.service.createTicket(
        'customer',
        CUSTOMER_A,
        ticketDto({
          attachments: [{ fileName: 'invoice.pdf', mimeType: 'application/pdf', dataBase64: eicarPdf }],
        }),
        { now: NOW, env: ENV },
      ),
    );
    expect(infected.status).toBe(400);
    expect(infected.body.code).toBe('RIDE_SUPPORT_ATTACHMENT_REJECTED');

    const tooMany = await errorOf(
      h.service.createTicket(
        'customer',
        CUSTOMER_A,
        ticketDto({
          attachments: [
            { fileName: 'a.png', mimeType: 'image/png', dataBase64: PNG_1X1_BASE64 },
            { fileName: 'b.png', mimeType: 'image/png', dataBase64: PNG_1X1_BASE64 },
            { fileName: 'c.png', mimeType: 'image/png', dataBase64: PNG_1X1_BASE64 },
          ],
        }),
        { now: NOW, env: ENV },
      ),
    );
    expect(tooMany.status).toBe(400);
    expect(tooMany.body).toMatchObject({
      code: 'RIDE_SUPPORT_ATTACHMENT_LIMIT',
      reasonCode: 'TOO_MANY_ATTACHMENTS',
    });

    // Storage failure cleans up already written attachments and fails closed.
    const hFail = setup({
      savePrivate: jest
        .fn()
        .mockResolvedValueOnce({
          fileRef: 'private/support/first.png',
          url: '/media/first.png',
          mime: 'image/png',
          size: 10,
          originalName: 'a.png',
        })
        .mockRejectedValueOnce(new Error('storage down')),
    });
    const storageError = await errorOf(
      hFail.service.createTicket(
        'customer',
        CUSTOMER_A,
        ticketDto({
          attachments: [
            { fileName: 'a.png', mimeType: 'image/png', dataBase64: PNG_1X1_BASE64 },
            { fileName: 'b.png', mimeType: 'image/png', dataBase64: PNG_1X1_BASE64 },
          ],
        }),
        { now: NOW, env: ENV },
      ),
    );
    expect(storageError.status).toBe(503);
    expect(storageError.body.code).toBe('RIDE_SUPPORT_ATTACHMENT_STORAGE_FAILED');
    expect(hFail.storage.deleteFile).toHaveBeenCalledWith('private/support/first.png');
    expect(hFail.tickets.rows).toEqual([]);
  });

  it('sweeps SLA breaches once, flags resolution breaches and optionally auto-escalates', async () => {
    const h = setup();
    const t1 = await h.service.createTicket('customer', CUSTOMER_A, ticketDto(), { now: NOW, env: ENV });
    const early = await h.service.runSlaSweep(new Date(NOW.getTime() + 30 * 60_000), ENV);
    expect(early).toMatchObject({ breached: 0, escalated: 0 });
    const disabled = await h.service.runSlaSweep(new Date(NOW.getTime() + 61 * 60_000), {
      ...ENV,
      RIDES_SUPPORT_SLA_ENABLED: 'false',
    });
    expect(disabled).toEqual({ scanned: 0, breached: 0, escalated: 0 });
    const breachedAt = new Date(NOW.getTime() + 61 * 60_000);
    const swept = await h.service.runSlaSweep(breachedAt, ENV);
    expect(swept).toMatchObject({ scanned: 1, breached: 1, escalated: 0 });
    const row = await h.service.getAdminTicket(ADMIN_A, t1.ticketId, { now: breachedAt, env: ENV });
    expect(row).toMatchObject({ slaBreached: true, firstResponseBreached: true, resolutionBreached: false });
    expect(row.events.map((e: any) => e.type)).toContain('sla_breached');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: RIDE_SUPPORT_AUDIT_ACTIONS.slaBreached }),
    );
    const secondSweep = await h.service.runSlaSweep(new Date(NOW.getTime() + 62 * 60_000), ENV);
    expect(secondSweep).toMatchObject({ breached: 0 });

    // Resolution breach on a responded ticket (first response met at NOW+5m).
    const h2 = setup();
    const t2 = await h2.service.createTicket('customer', CUSTOMER_A, ticketDto(), { now: NOW, env: ENV });
    await h2.service.addStaffMessage(
      ADMIN_A,
      t2.ticketId,
      { text: 'Investigating now.' },
      { now: new Date(NOW.getTime() + 5 * 60_000), env: ENV },
    );
    const resolutionSweep = await h2.service.runSlaSweep(
      new Date(NOW.getTime() + 1441 * 60_000),
      ENV,
    );
    expect(resolutionSweep).toMatchObject({ breached: 1, escalated: 0 });
    const resolvedRow = await h2.service.getAdminTicket(ADMIN_A, t2.ticketId, {
      now: new Date(NOW.getTime() + 1441 * 60_000),
      env: ENV,
    });
    expect(resolvedRow).toMatchObject({
      firstResponseBreached: false,
      resolutionBreached: true,
      slaBreached: true,
    });

    // Auto-escalation once on breach when configured.
    const h3 = setup();
    const autoEnv = { ...ENV, RIDE_SUPPORT_AUTO_ESCALATE_ON_BREACH: 'true' };
    const t3 = await h3.service.createTicket('customer', CUSTOMER_A, ticketDto(), { now: NOW, env: autoEnv });
    const autoSweep = await h3.service.runSlaSweep(new Date(NOW.getTime() + 2 * 3_600_000), autoEnv);
    expect(autoSweep).toMatchObject({ breached: 1, escalated: 1 });
    const autoRow = await h3.service.getAdminTicket(ADMIN_A, t3.ticketId, {
      now: new Date(NOW.getTime() + 2 * 3_600_000),
      env: autoEnv,
    });
    expect(autoRow).toMatchObject({
      status: 'escalated',
      escalationLevel: 1,
      escalatedBy: 'support_sla_sweep',
      escalationReason: 'SLA breach auto-escalation',
    });
    expect(autoRow.events.map((e: any) => e.type)).toEqual(
      expect.arrayContaining(['sla_breached', 'escalated', 'status_changed']),
    );
    expect(h3.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: RIDE_SUPPORT_AUDIT_ACTIONS.autoEscalated }),
    );
  });

  it('isolates admin queues by tenant and computes metrics by category and tenant', async () => {
    const h = setup();
    const now = NOW;
    const t1 = await h.service.createTicket(
      'customer',
      CUSTOMER_A,
      ticketDto({ category: 'ride', priority: 'high' }),
      { now, env: ENV },
    );
    const t2 = await h.service.createTicket(
      'customer',
      CUSTOMER_A2,
      ticketDto({ subject: 'Refund not received', description: 'Refund pending for 5 days', category: 'payment' }),
      { now: new Date(now.getTime() + 10 * 60_000), env: ENV },
    );
    const tB = await h.service.createTicket(
      'customer',
      CUSTOMER_B,
      ticketDto({ category: 'ride', subject: 'Other tenant ticket' }),
      { now, env: ENV },
    );
    await h.service.addStaffMessage(
      ADMIN_A,
      t1.ticketId,
      { text: 'We are checking your ride.' },
      { now: new Date(now.getTime() + 15 * 60_000), env: ENV },
    );
    await h.service.updateTicket(
      ADMIN_A,
      t2.ticketId,
      { status: 'resolved' },
      { now: new Date(now.getTime() + 30 * 60_000), env: ENV },
    );
    await h.service.updateTicket(
      ADMIN_A,
      t1.ticketId,
      { assignee: 'agent_priya' },
      { now: new Date(now.getTime() + 16 * 60_000), env: ENV },
    );

    const queueA = await h.service.listAdminTickets(ADMIN_A, {}, { now, env: ENV });
    expect(queueA.map((ticket: any) => ticket.ticketId).sort()).toEqual([t1.ticketId, t2.ticketId].sort());
    const queueB = await h.service.listAdminTickets(ADMIN_B, {}, { now, env: ENV });
    expect(queueB.map((ticket: any) => ticket.ticketId)).toEqual([tB.ticketId]);
    const crossTenant = await errorOf(
      h.service.getAdminTicket(ADMIN_A, tB.ticketId, { now, env: ENV }),
    );
    expect(crossTenant.status).toBe(404);
    expect(crossTenant.body.code).toBe('RIDE_SUPPORT_TICKET_NOT_FOUND');
    const categoryFilter = await h.service.listAdminTickets(
      ADMIN_A,
      { category: 'payment' },
      { now, env: ENV },
    );
    expect(categoryFilter.map((ticket: any) => ticket.ticketId)).toEqual([t2.ticketId]);
    const assigneeFilter = await h.service.listAdminTickets(
      ADMIN_A,
      { assignee: 'agent_priya' },
      { now, env: ENV },
    );
    expect(assigneeFilter.map((ticket: any) => ticket.ticketId)).toEqual([t1.ticketId]);

    const metricsA = await h.service.getMetrics(ADMIN_A, {}, { now, env: ENV });
    expect(metricsA.totals).toMatchObject({
      total: 2,
      open: 1,
      resolved: 1,
      escalated: 0,
      slaBreaches: 0,
      avgFirstResponseMins: 17.5,
      avgResolutionMins: 20,
    });
    expect(metricsA.byTenant).toHaveLength(1);
    expect(metricsA.byTenant[0]).toMatchObject({ companyId: 'comp_a', total: 2 });
    const rideMetric = metricsA.byCategory.find((row: any) => row.category === 'ride');
    expect(rideMetric).toMatchObject({ total: 1, open: 1, resolved: 0, avgFirstResponseMins: 15 });
    const paymentMetric = metricsA.byCategory.find((row: any) => row.category === 'payment');
    expect(paymentMetric).toMatchObject({ total: 1, open: 0, resolved: 1, avgResolutionMins: 20 });
    expect(metricsA.byCategory).toHaveLength(9);

    const platformMetrics = await h.service.getMetrics(SUPERADMIN, {}, { now, env: ENV });
    expect(platformMetrics.totals.total).toBe(3);
    expect(platformMetrics.byTenant.map((row: any) => row.companyId).sort()).toEqual(['comp_a', 'comp_b']);
    const filteredPlatform = await h.service.getMetrics(
      SUPERADMIN,
      { companyId: 'comp_b' },
      { now, env: ENV },
    );
    expect(filteredPlatform.totals.total).toBe(1);
    expect(filteredPlatform.byTenant).toEqual([
      expect.objectContaining({ companyId: 'comp_b', total: 1 }),
    ]);
  });
});
