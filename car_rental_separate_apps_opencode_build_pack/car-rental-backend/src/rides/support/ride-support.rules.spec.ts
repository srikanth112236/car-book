import { BadRequestException } from '@nestjs/common';
import {
  RIDE_SUPPORT_DEFAULTS,
  RIDE_SUPPORT_ENV,
  RIDE_SUPPORT_MAX_SUBJECT_LENGTH,
  applySupportPriorityChange,
  canTransitionSupportStatus,
  computeSupportSlaDueDates,
  computeSupportSlaSnapshot,
  decodeSupportAttachmentBase64,
  evaluateSupportSlaBreach,
  normalizeSupportAttachmentInput,
  normalizeSupportCategory,
  normalizeSupportPriority,
  normalizeSupportStatus,
  pauseSupportSla,
  resolveRideSupportConfig,
  resolveSupportPrioritySla,
  resumeSupportSla,
  sanitizeSupportAttachmentFileName,
  validateSupportAttachmentBytes,
  validateSupportMessageInput,
} from './ride-support.rules';

const NOW = new Date('2026-12-23T07:00:00.000Z');
const CONFIG = resolveRideSupportConfig({});
const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function errorResponse(fn: () => any): any {
  try {
    fn();
  } catch (error: any) {
    return error?.getResponse?.() ?? {};
  }
  return null;
}

describe('support SLA & ticketing rules (P2.4)', () => {
  it('resolves SLA config defaults, clamps, pause policy and priority targets', () => {
    expect(CONFIG).toMatchObject({
      firstResponseMinutes: 60,
      resolutionMinutes: 1440,
      pausePolicy: 'waiting_on_customer',
      autoEscalateOnBreach: false,
      tickIntervalMs: 60_000,
      attachmentMaxBytes: 5 * 1024 * 1024,
      attachmentsPerMessage: 3,
      maxTotalAttachments: 15,
      attachmentUrlTtlSec: 900,
    });
    const custom = resolveRideSupportConfig({
      [RIDE_SUPPORT_ENV.firstResponseMinutes]: '30',
      [RIDE_SUPPORT_ENV.resolutionMinutes]: '480',
      [RIDE_SUPPORT_ENV.pausePolicy]: 'none',
      [RIDE_SUPPORT_ENV.autoEscalateOnBreach]: 'true',
      [RIDE_SUPPORT_ENV.attachmentMaxBytes]: '999999999',
      [RIDE_SUPPORT_ENV.attachmentsPerMessage]: '0',
      [RIDE_SUPPORT_ENV.maxTotalAttachments]: '999',
      [RIDE_SUPPORT_ENV.attachmentUrlTtlSec]: '10',
      [RIDE_SUPPORT_ENV.tickIntervalMs]: '1000',
    });
    expect(custom).toMatchObject({
      firstResponseMinutes: 30,
      resolutionMinutes: 480,
      pausePolicy: 'none',
      autoEscalateOnBreach: true,
      attachmentMaxBytes: 7 * 1024 * 1024,
      attachmentsPerMessage: 1,
      maxTotalAttachments: 50,
      attachmentUrlTtlSec: 60,
      tickIntervalMs: 15_000,
    });
    expect(resolveSupportPrioritySla('urgent', CONFIG)).toEqual({
      firstResponseMinutes: 15,
      resolutionMinutes: 360,
    });
    expect(resolveSupportPrioritySla('high', CONFIG)).toEqual({
      firstResponseMinutes: 30,
      resolutionMinutes: 720,
    });
    expect(resolveSupportPrioritySla('medium', CONFIG)).toEqual({
      firstResponseMinutes: 60,
      resolutionMinutes: 1440,
    });
    expect(resolveSupportPrioritySla('low', CONFIG)).toEqual({
      firstResponseMinutes: 120,
      resolutionMinutes: 2880,
    });
  });

  it('normalizes ticket vocabulary and computes due dates', () => {
    expect(normalizeSupportStatus('IN_PROGRESS')).toBe('in_progress');
    expect(normalizeSupportCategory('Payment')).toBe('payment');
    expect(normalizeSupportPriority(undefined)).toBe('medium');
    expect(normalizeSupportPriority('URGENT')).toBe('urgent');
    expect(errorResponse(() => normalizeSupportStatus('pending'))).toMatchObject({
      code: 'RIDE_SUPPORT_INVALID',
      reasonCode: 'INVALID_STATUS',
    });
    expect(errorResponse(() => normalizeSupportCategory('billing'))).toMatchObject({
      reasonCode: 'INVALID_CATEGORY',
    });
    expect(errorResponse(() => normalizeSupportPriority('critical'))).toMatchObject({
      reasonCode: 'INVALID_PRIORITY',
    });
    expect(RIDE_SUPPORT_MAX_SUBJECT_LENGTH).toBe(140);
    const due = computeSupportSlaDueDates({ priority: 'medium', now: NOW, config: CONFIG });
    expect(due.firstResponseDueAt.toISOString()).toBe('2026-12-23T08:00:00.000Z');
    expect(due.resolutionDueAt.toISOString()).toBe('2026-12-24T07:00:00.000Z');
    expect(due.slaDueAt.toISOString()).toBe(due.firstResponseDueAt.toISOString());
  });

  it('pauses SLA while waiting on customer and resumes on requester response with due-date shift', () => {
    const ticket = {
      status: 'in_progress',
      priority: 'medium',
      slaPaused: false,
      slaPausedTotalMs: 0,
      firstResponseDueAt: new Date('2026-12-23T08:00:00.000Z'),
      resolutionDueAt: new Date('2026-12-24T07:00:00.000Z'),
      firstRespondedAt: new Date('2026-12-23T07:10:00.000Z'),
      slaDueAt: new Date('2026-12-24T07:00:00.000Z'),
    };
    const paused = pauseSupportSla(ticket, new Date('2026-12-23T07:20:00.000Z'), CONFIG);
    expect(paused.paused).toBe(true);
    expect(paused.patch).toMatchObject({ slaPaused: true });
    expect(pauseSupportSla({ ...ticket, slaPaused: true }, NOW, CONFIG).paused).toBe(false);
    expect(
      pauseSupportSla(ticket, NOW, { ...CONFIG, pausePolicy: 'none' }).paused,
    ).toBe(false);

    const pausedTicket = {
      ...ticket,
      status: 'waiting_on_customer',
      slaPaused: true,
      slaPausedAt: new Date('2026-12-23T07:20:00.000Z'),
    };
    const resumed = resumeSupportSla(pausedTicket, new Date('2026-12-23T08:20:00.000Z'));
    expect(resumed.resumed).toBe(true);
    expect(resumed.pausedMs).toBe(3_600_000);
    expect(resumed.patch).toMatchObject({
      slaPaused: false,
      slaPausedAt: null,
      slaPausedTotalMs: 3_600_000,
    });
    expect((resumed.patch.resolutionDueAt as Date).toISOString()).toBe('2026-12-24T08:00:00.000Z');
    expect((resumed.patch.slaDueAt as Date).toISOString()).toBe('2026-12-24T08:00:00.000Z');
    // First response due shifts only when no first response happened yet.
    const noFirst = resumeSupportSla(
      {
        ...pausedTicket,
        firstRespondedAt: undefined,
        firstResponseDueAt: new Date('2026-12-23T08:00:00.000Z'),
      },
      new Date('2026-12-23T08:20:00.000Z'),
    );
    expect((noFirst.patch.firstResponseDueAt as Date).toISOString()).toBe('2026-12-23T09:00:00.000Z');
    expect(resumeSupportSla(ticket, NOW)).toEqual({ patch: {}, pausedMs: 0, resumed: false });
  });

  it('computes SLA snapshots, breach states and priority-change recalculations', () => {
    const fresh = {
      status: 'open',
      priority: 'medium',
      slaPaused: false,
      slaPausedTotalMs: 0,
      firstResponseDueAt: new Date('2026-12-23T08:00:00.000Z'),
      resolutionDueAt: new Date('2026-12-24T07:00:00.000Z'),
    };
    const onTrack = computeSupportSlaSnapshot(fresh, NOW, CONFIG);
    expect(onTrack).toMatchObject({
      state: 'on_track',
      paused: false,
      breached: false,
      firstResponseBreached: false,
      resolutionBreached: false,
      dueAt: '2026-12-23T08:00:00.000Z',
    });
    expect(onTrack.remainingMs).toBe(3_600_000);
    const dueSoon = computeSupportSlaSnapshot(
      fresh,
      new Date('2026-12-23T07:50:00.000Z'),
      CONFIG,
    );
    expect(dueSoon.state).toBe('due_soon');
    const paused = computeSupportSlaSnapshot(
      { ...fresh, slaPaused: true, slaPausedAt: new Date('2026-12-23T07:15:00.000Z') },
      new Date('2026-12-23T09:00:00.000Z'),
      CONFIG,
    );
    expect(paused).toMatchObject({
      state: 'paused',
      paused: true,
      breached: false,
    });
    expect(paused.remainingMs).toBe(2_700_000);
    const breached = computeSupportSlaSnapshot(
      fresh,
      new Date('2026-12-23T08:01:00.000Z'),
      CONFIG,
    );
    expect(breached).toMatchObject({
      state: 'breached',
      firstResponseBreached: true,
      resolutionBreached: false,
      breached: true,
    });
    const evalBreach = evaluateSupportSlaBreach(fresh, new Date('2026-12-23T08:01:00.000Z'));
    expect(evalBreach).toMatchObject({
      firstResponseBreached: true,
      newlyFirst: true,
      newlyResolution: false,
      slaBreached: true,
    });
    expect(evaluateSupportSlaBreach(fresh, NOW)).toMatchObject({
      newlyFirst: false,
      newlyResolution: false,
      slaBreached: false,
    });
    expect(
      evaluateSupportSlaBreach(
        { ...fresh, slaPaused: true, slaPausedAt: new Date('2026-12-23T07:15:00.000Z') },
        new Date('2026-12-25T08:00:00.000Z'),
      ),
    ).toMatchObject({ newlyFirst: false, newlyResolution: false, slaBreached: false });

    const reprioritized = applySupportPriorityChange(fresh, 'urgent', NOW, CONFIG);
    expect(reprioritized).toMatchObject({
      priority: 'urgent',
      firstResponseBreached: false,
      resolutionBreached: false,
      slaBreached: false,
    });
    expect((reprioritized.firstResponseDueAt as Date).toISOString()).toBe('2026-12-23T07:15:00.000Z');
    expect((reprioritized.resolutionDueAt as Date).toISOString()).toBe('2026-12-23T13:00:00.000Z');
  });

  it('locks support status transitions and validates message input', () => {
    expect(canTransitionSupportStatus('open', 'in_progress')).toBe(true);
    expect(canTransitionSupportStatus('in_progress', 'waiting_on_customer')).toBe(true);
    expect(canTransitionSupportStatus('waiting_on_customer', 'resolved')).toBe(true);
    expect(canTransitionSupportStatus('resolved', 'open')).toBe(true);
    expect(canTransitionSupportStatus('resolved', 'in_progress')).toBe(true);
    expect(canTransitionSupportStatus('resolved', 'closed')).toBe(true);
    expect(canTransitionSupportStatus('closed', 'open')).toBe(false);
    expect(canTransitionSupportStatus('open', 'closed')).toBe(true);
    expect(canTransitionSupportStatus('bogus', 'open')).toBe(false);
    expect(validateSupportMessageInput(' hello ', 0)).toBe('hello');
    expect(validateSupportMessageInput('', 1)).toBeUndefined();
    expect(errorResponse(() => validateSupportMessageInput('  ', 0))).toMatchObject({
      code: 'RIDE_SUPPORT_INVALID',
      reasonCode: 'MESSAGE_EMPTY',
    });
    expect(errorResponse(() => validateSupportMessageInput('x'.repeat(4001), 0))).toMatchObject({
      reasonCode: 'MESSAGE_TOO_LONG',
    });
  });

  it('validates attachment MIME, extension, magic bytes, base64 and size limits', () => {
    const decoded = decodeSupportAttachmentBase64(PNG_1X1_BASE64, 1024);
    expect(decoded.length).toBeGreaterThan(8);
    expect(validateSupportAttachmentBytes(decoded, 'image/png')).toBe('image/png');
    expect(sanitizeSupportAttachmentFileName('proof photo.png', 'image/png')).toBe('proof photo.png');
    expect(errorResponse(() => sanitizeSupportAttachmentFileName('proof.exe', 'image/png'))).toMatchObject({
      code: 'RIDE_SUPPORT_ATTACHMENT_NAME_INVALID',
    });
    expect(errorResponse(() => sanitizeSupportAttachmentFileName('proof.png', 'application/pdf'))).toMatchObject({
      code: 'RIDE_SUPPORT_ATTACHMENT_NAME_INVALID',
    });
    expect(errorResponse(() => validateSupportAttachmentBytes(decoded, 'application/pdf'))).toMatchObject({
      code: 'RIDE_SUPPORT_ATTACHMENT_INVALID',
    });
    expect(errorResponse(() => decodeSupportAttachmentBase64('not-base64!!', 1024))).toMatchObject({
      code: 'RIDE_SUPPORT_ATTACHMENT_INVALID',
    });
    expect(errorResponse(() => decodeSupportAttachmentBase64('', 1024))).toMatchObject({
      code: 'RIDE_SUPPORT_ATTACHMENT_EMPTY',
    });
    expect(errorResponse(() => decodeSupportAttachmentBase64(PNG_1X1_BASE64, 8))).toMatchObject({
      code: 'RIDE_SUPPORT_ATTACHMENT_TOO_LARGE',
      maxBytes: 8,
    });
    expect(errorResponse(() => normalizeSupportAttachmentInput({
      fileName: 'proof.png',
      mimeType: 'image/gif',
      dataBase64: PNG_1X1_BASE64,
    }, 1024))).toMatchObject({
      code: 'RIDE_SUPPORT_ATTACHMENT_TYPE_UNSUPPORTED',
    });
    const normalized = normalizeSupportAttachmentInput({
      fileName: 'proof.png',
      mimeType: 'image/png',
      dataBase64: `data:image/png;base64,${PNG_1X1_BASE64}`,
    }, 1024);
    expect(normalized).toMatchObject({
      fileName: 'proof.png',
      mimeType: 'image/png',
      sizeBytes: decoded.length,
    });
    expect(normalized.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
