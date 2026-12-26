import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RiderActiveJobPanel } from '../components/RiderActiveJobPanel';
import { RiderOfferCard } from '../components/RiderOfferCard';
import { RiderApiError } from '../api/rider-availability.api';
import { riderJobFlowApi } from '../api/rider-job-flow.api';
import {
  activeJobStep,
  activeTargetStage,
  canCompleteRto,
  canDeliverVerify,
  canMarkArrived,
  canPickupVerify,
  canReportFail,
  canStartRto,
  formatInr,
  formatKm,
  isOfferExpired,
  isRiderChatStatusOpen,
  jobStatusLabel,
  maskedCallPurposeForStatus,
  offerExpiryLabel,
  offerRemainingSeconds,
  parsePhotoRefs,
  riderChatSenderLabel,
  riderNavigationUrl,
  validateOtpInput,
  validateProofForm,
  type RiderJobDetailView,
  type RiderOfferView,
} from './rider-job-flow-view';

const NOW_MS = Date.parse('2026-12-19T10:00:00.000Z');

const OFFER: RiderOfferView = {
  offerId: 'off_1',
  jobId: 'job_1',
  pickupArea: 'Indiranagar, Bengaluru',
  dropArea: 'Koramangala, Bengaluru',
  distanceKm: 6.5,
  fare: 139.24,
  earnings: 96.4,
  weightKg: 2,
  itemType: 'small_parcel',
  paymentMode: 'prepaid',
  expiresAt: new Date(NOW_MS + 15_000).toISOString(),
  vehicleClass: '2W',
  durationMin: 18,
  roadDistanceApproximate: true,
  pickupZoneId: 'zone_blr',
  dropZoneId: 'zone_blr',
};

const JOB: RiderJobDetailView = {
  jobId: 'job_1',
  jobNumber: 'DEL-20261219-FLOW1',
  status: 'en_route_pickup',
  assignmentId: 'asg_1',
  leaseToken: 'lease_token',
  vehicleClass: '2W',
  distanceKm: 6.5,
  pickupAddress: '12 100ft road, Indiranagar, Bengaluru, 560038',
  dropAddress: '99 80ft road, Koramangala, Bengaluru, 560034',
  pickupLat: 12.9716,
  pickupLng: 77.5946,
  dropLat: 12.9352,
  dropLng: 77.6245,
  pickupContactName: 'Asha',
  pickupContactPhone: '9876543210',
  dropContactName: 'Ravi',
  dropContactPhone: '9123456780',
  itemCategory: 'small_parcel',
  itemDescription: 'Books',
  weightKg: 2,
  paymentMode: 'prepaid',
  total: 139.24,
  earnings: 96.4,
  pickupOtpRequired: true,
  dropOtpRequired: true,
  pickupOtpHint: 'Ask the customer for the 4-digit pickup OTP at handover',
  declaredValue: 2500,
  insuranceActive: false,
  insuranceDisclosure: 'Insurance not yet active',
  paymentDisclosure: 'Dev payment adapter (no-op): no real money was charged.',
  leaseExpiresAt: new Date(NOW_MS + 3_600_000).toISOString(),
  scheduledAt: new Date(NOW_MS + 1_800_000).toISOString(),
};

const renderOffer = (props: Parameters<typeof RiderOfferCard>[0]) =>
  renderToStaticMarkup(createElement(RiderOfferCard, props));
const renderJob = (props: Parameters<typeof RiderActiveJobPanel>[0]) =>
  renderToStaticMarkup(createElement(RiderActiveJobPanel, props));

describe('rider job flow view helpers (Chunk 5.8)', () => {
  it('computes offer countdown/expiry and formats money/distance honestly', () => {
    expect(offerRemainingSeconds(OFFER.expiresAt, NOW_MS)).toBe(15);
    expect(offerRemainingSeconds(OFFER.expiresAt, NOW_MS + 15_000)).toBe(0);
    expect(offerRemainingSeconds('bad-date', NOW_MS)).toBe(0);
    expect(offerRemainingSeconds(null, NOW_MS)).toBe(0);
    expect(isOfferExpired(OFFER.expiresAt, NOW_MS)).toBe(false);
    expect(isOfferExpired(OFFER.expiresAt, NOW_MS + 15_000)).toBe(true);
    expect(offerExpiryLabel(OFFER.expiresAt, NOW_MS)).toBe('Expires in 15s');
    expect(offerExpiryLabel(OFFER.expiresAt, NOW_MS + 16_000)).toBe('Offer expired');
    expect(formatInr(139.24)).toBe('₹139.24');
    expect(formatInr(undefined)).toBe('—');
    expect(formatKm(6.5, true)).toBe('6.5 km (approx.)');
    expect(formatKm(undefined)).toBe('—');
  });

  it('maps active job status to steps and action capabilities', () => {
    expect(jobStatusLabel('en_route_pickup')).toBe('Heading to pickup');
    expect(jobStatusLabel('arrived_drop')).toBe('At drop - verify OTP & complete');
    expect(jobStatusLabel('unknown_status')).toBe('unknown status');
    expect(activeJobStep('rider_assigned')).toMatchObject({ code: 'to_pickup' });
    expect(activeJobStep('arrived_pickup')).toMatchObject({ code: 'verify_pickup' });
    expect(activeJobStep('in_transit')).toMatchObject({ code: 'to_drop' });
    expect(activeJobStep('arrived_drop')).toMatchObject({ code: 'verify_drop' });
    expect(activeJobStep('delivered')).toMatchObject({ code: 'completed' });
    expect(activeJobStep('rto_in_progress')).toMatchObject({ code: 'rto' });
    expect(activeJobStep('failed')).toMatchObject({ code: 'failed' });

    expect(activeTargetStage({ ...JOB, status: 'en_route_pickup' })).toBe('pickup');
    expect(activeTargetStage({ ...JOB, status: 'arrived_pickup' })).toBe('pickup');
    expect(activeTargetStage({ ...JOB, status: 'in_transit' })).toBe('drop');
    expect(activeTargetStage({ ...JOB, status: 'arrived_drop' })).toBe('drop');
    expect(activeTargetStage({ ...JOB, status: 'delivered' })).toBeNull();

    expect(canMarkArrived({ ...JOB, status: 'en_route_pickup' }, 'pickup')).toBe(true);
    expect(canMarkArrived({ ...JOB, status: 'arrived_pickup' }, 'pickup')).toBe(false);
    expect(canMarkArrived({ ...JOB, status: 'in_transit' }, 'drop')).toBe(true);
    expect(canMarkArrived(null, 'pickup')).toBe(false);
    expect(canPickupVerify({ ...JOB, status: 'arrived_pickup' })).toBe(true);
    expect(canPickupVerify({ ...JOB, status: 'en_route_pickup' })).toBe(false);
    expect(canDeliverVerify({ ...JOB, status: 'arrived_drop' })).toBe(true);
    expect(canDeliverVerify({ ...JOB, status: 'arrived_pickup' })).toBe(false);
    expect(canStartRto({ ...JOB, status: 'picked_up' })).toBe(true);
    expect(canStartRto({ ...JOB, status: 'arrived_drop' })).toBe(true);
    expect(canStartRto({ ...JOB, status: 'arrived_pickup' })).toBe(false);
    expect(canCompleteRto({ ...JOB, status: 'rto_in_progress' })).toBe(true);
    expect(canCompleteRto({ ...JOB, status: 'in_transit' })).toBe(false);
    expect(canReportFail({ ...JOB, status: 'en_route_pickup' })).toBe(true);
    expect(canReportFail({ ...JOB, status: 'delivered' })).toBe(false);
    expect(canReportFail(null)).toBe(false);
  });

  it('builds navigation URLs from real job coordinates and validates OTP/photo proof forms', () => {
    expect(riderNavigationUrl(JOB, 'pickup')).toBe(
      'geo:12.9716,77.5946?q=12.9716,77.5946(12%20100ft%20road%2C%20Indiranagar%2C%20Bengaluru%2C%20560038)',
    );
    expect(riderNavigationUrl(JOB, 'drop')).toContain('geo:12.9352,77.6245');
    expect(riderNavigationUrl({ ...JOB, pickupLat: undefined }, 'pickup')).toBeUndefined();

    expect(parsePhotoRefs(' p1, p2\np1,, p3 ')).toEqual(['p1', 'p2', 'p3']);
    expect(parsePhotoRefs('')).toEqual([]);
    expect(validateOtpInput('123456')).toBe(true);
    expect(validateOtpInput('1234')).toBe(true);
    expect(validateOtpInput('123')).toBe(false);
    expect(validateOtpInput('12ab')).toBe(false);
    expect(validateProofForm({ otp: '123456', photoRefs: 'p1' })).toBeNull();
    expect(validateProofForm({ otp: '12', photoRefs: 'p1' })).toContain('OTP');
    expect(validateProofForm({ otp: '123456', photoRefs: '' })).toContain('photo reference');
    expect(validateProofForm({ otp: '', photoRefs: '', requireOtp: false })).toContain('photo reference');
  });
});

describe('rider offer/active job UI components (Chunk 5.8)', () => {
  it('renders the full upfront offer card with countdown, earnings, prepaid mode, decline reasons and disabled expiry state', () => {
    const html = renderOffer({ offer: OFFER, nowMs: NOW_MS, onAccept: () => undefined, onDecline: () => undefined });
    expect(html).toContain('data-testid="rider-offer-card"');
    expect(html).toContain('data-offer-id="off_1"');
    expect(html).toContain('data-expired="false"');
    expect(html).toContain('data-remaining-sec="15"');
    expect(html).toContain('Indiranagar, Bengaluru');
    expect(html).toContain('Koramangala, Bengaluru');
    expect(html).toContain('6.5 km (approx.)');
    expect(html).toContain('2 kg');
    expect(html).toContain('small_parcel');
    expect(html).toContain('Prepaid');
    expect(html).toContain('₹139.24');
    expect(html).toContain('₹96.40');
    expect(html).toContain('Expires in 15s');
    expect(html).not.toContain('100ft road');
    expect(html).not.toContain('9876543210');
    expect(html).toContain('Too far');
    expect(html).toContain('Unsafe item');
    expect(html).toMatch(/data-testid="rider-offer-accept"[^>]*>[\s\S]*Accept offer/);
    expect(html).not.toMatch(/data-testid="rider-offer-accept"[^>]*disabled=""/);

    const expired = renderOffer({ offer: OFFER, nowMs: NOW_MS + 15_000, busy: true });
    expect(expired).toContain('data-expired="true"');
    expect(expired).toContain('This offer expired');
    expect(expired).toContain('Offer expired');
    expect(expired).toMatch(/data-testid="rider-offer-accept"[^>]*disabled=""/);
    expect(expired).toMatch(/data-testid="rider-offer-decline"[^>]*disabled=""/);
  });

  it('renders active job full details, navigation link, arrival action and stage-specific forms', () => {
    const baseProps = {
      job: JOB,
      nowMs: NOW_MS,
      onArrive: () => undefined,
      onPickupVerify: () => undefined,
      onDeliverVerify: () => undefined,
      onFail: () => undefined,
      onRto: () => undefined,
    };
    const toPickup = renderJob(baseProps);
    expect(toPickup).toContain('data-testid="rider-active-job-panel"');
    expect(toPickup).toContain('data-status="en_route_pickup"');
    expect(toPickup).toContain('data-step="to_pickup"');
    expect(toPickup).toContain('DEL-20261219-FLOW1');
    expect(toPickup).toContain('12 100ft road, Indiranagar, Bengaluru, 560038');
    expect(toPickup).toContain('99 80ft road, Koramangala, Bengaluru, 560034');
    expect(toPickup).toContain('Asha');
    expect(toPickup).toContain('9876543210');
    expect(toPickup).toContain('Ravi');
    expect(toPickup).toContain('9123456780');
    expect(toPickup).toContain('Books');
    expect(toPickup).toContain('₹96.40');
    expect(toPickup).toContain('Insurance not yet active');
    expect(toPickup).toContain('Dev payment adapter');
    expect(toPickup).toContain('data-testid="rider-navigation-link"');
    expect(toPickup).toContain('href="geo:12.9716,77.5946?q=12.9716,77.5946(');
    expect(toPickup).toContain('data-testid="rider-mark-arrived-pickup"');
    expect(toPickup).toContain('data-testid="rider-fail-form"');
    expect(toPickup).not.toContain('data-testid="rider-pickup-form"');
    expect(toPickup).not.toContain('data-testid="rider-deliver-form"');

    const arrivedPickup = renderJob({ ...baseProps, job: { ...JOB, status: 'arrived_pickup' } });
    expect(arrivedPickup).toContain('data-status="arrived_pickup"');
    expect(arrivedPickup).not.toContain('data-testid="rider-mark-arrived-pickup"');
    expect(arrivedPickup).toContain('data-testid="rider-pickup-form"');
    expect(arrivedPickup).toContain('aria-label="Pickup OTP"');
    expect(arrivedPickup).toContain('aria-label="Pickup photo references"');
    expect(arrivedPickup).toContain('data-testid="rider-pickup-submit"');
    expect(arrivedPickup).toContain('Ask the customer for the 4-digit pickup OTP at handover');
    expect(arrivedPickup).not.toContain('data-testid="rider-deliver-form"');

    const inTransit = renderJob({ ...baseProps, job: { ...JOB, status: 'in_transit' } });
    expect(inTransit).toContain('data-step="to_drop"');
    expect(inTransit).toContain('data-testid="rider-navigation-link"');
    expect(inTransit).toContain('href="geo:12.9352,77.6245');
    expect(inTransit).toContain('data-testid="rider-mark-arrived-drop"');
    expect(inTransit).toContain('data-testid="rider-rto-start-form"');
    expect(inTransit).toContain('data-testid="rider-fail-form"');

    const arrivedDrop = renderJob({ ...baseProps, job: { ...JOB, status: 'arrived_drop' } });
    expect(arrivedDrop).toContain('data-testid="rider-deliver-form"');
    expect(arrivedDrop).toContain('aria-label="Drop OTP"');
    expect(arrivedDrop).toContain('aria-label="Delivery photo references"');
    expect(arrivedDrop).toContain('aria-label="Signature reference"');
    expect(arrivedDrop).toContain('aria-label="Receiver name"');
    expect(arrivedDrop).toContain('data-testid="rider-deliver-submit"');
    expect(arrivedDrop).toContain('data-testid="rider-rto-start-form"');

    const rto = renderJob({ ...baseProps, job: { ...JOB, status: 'rto_in_progress' } });
    expect(rto).toContain('data-testid="rider-rto-complete-form"');
    expect(rto).toContain('aria-label="RTO proof photo references"');
    expect(rto).toContain('data-testid="rider-rto-complete-submit"');
    expect(rto).not.toContain('data-testid="rider-mark-arrived-pickup"');
    expect(rto).not.toContain('data-testid="rider-fail-form"');

    const delivered = renderJob({
      ...baseProps,
      job: { ...JOB, status: 'delivered', dropVerifiedAt: '2026-12-19T10:05:00.000Z' },
      notice: 'Delivery completed and proof captured.',
      error: 'Previous error',
    });
    expect(delivered).toContain('data-testid="rider-job-complete"');
    expect(delivered).toContain('Delivery completed and proof captured.');
    expect(delivered).toContain('data-testid="rider-job-notice"');
    expect(delivered).toContain('data-testid="rider-job-error"');
    expect(delivered).not.toContain('data-testid="rider-deliver-form"');
    expect(delivered).not.toContain('data-testid="rider-fail-form"');
  });
});

describe('rider job flow API client (Chunk 5.8)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses rider bearer + Idempotency-Key on mutations and maps API errors', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      if (url.endsWith('/rider/offers')) {
        expect(init.method).toBe('GET');
        return new Response(JSON.stringify([OFFER]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/rider/offers/off_1/accept')) {
        return new Response(
          JSON.stringify({
            assignmentId: 'asg_1',
            jobId: 'job_1',
            leaseToken: 'lease_1',
            leaseExpiresAt: '2026-12-19T11:00:00.000Z',
            status: 'en_route_pickup',
            pickupOtpHint: 'Ask customer',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/rider/jobs/active')) {
        return new Response(
          JSON.stringify({ code: 'NO_ACTIVE_JOB', message: 'No active delivery job' }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/rider/jobs/job_1/pickup-verify')) {
        return new Response(JSON.stringify({ ok: true, jobId: 'job_1', status: 'in_transit' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/rider/offers/off_expired/accept')) {
        return new Response(
          JSON.stringify({ code: 'OFFER_EXPIRED', message: 'Offer has expired' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const token = 'rider-token';

    await expect(riderJobFlowApi.listOffers(token)).resolves.toEqual([OFFER]);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/rider/offers'),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer rider-token' }),
      }),
    );

    const accepted = await riderJobFlowApi.acceptOffer(token, 'off_1', 'idem-accept-1');
    expect(accepted.status).toBe('en_route_pickup');
    const acceptCall = fetchMock.mock.calls.find((call) => String(call[0]).endsWith('/accept'))!;
    expect(acceptCall[1]).toMatchObject({
      method: 'POST',
      headers: expect.objectContaining({
        Authorization: 'Bearer rider-token',
        'Idempotency-Key': 'idem-accept-1',
      }),
    });

    await expect(riderJobFlowApi.getActiveJob(token)).resolves.toBeNull();

    await riderJobFlowApi.pickupVerify(
      token,
      'job_1',
      { otp: '123456', photoIds: ['p1'], sealIntact: true },
      'idem-pickup-1',
    );
    const pickupCall = fetchMock.mock.calls.find((call) => String(call[0]).endsWith('/pickup-verify'))!;
    expect(pickupCall[1]).toMatchObject({
      method: 'POST',
      headers: expect.objectContaining({ 'Idempotency-Key': 'idem-pickup-1' }),
    });
    expect(JSON.parse(pickupCall[1].body)).toEqual({
      otp: '123456',
      photoIds: ['p1'],
      sealIntact: true,
    });

    await expect(riderJobFlowApi.acceptOffer(token, 'off_expired', 'idem-2')).rejects.toMatchObject({
      name: 'RiderApiError',
      status: 409,
      code: 'OFFER_EXPIRED',
    });
    await expect(riderJobFlowApi.acceptOffer(token, 'off_expired', 'idem-2')).rejects.toBeInstanceOf(
      RiderApiError,
    );
  });

  it('maps masked chat/call helpers and sends rider bearer + Idempotency-Key', async () => {
    expect(isRiderChatStatusOpen('en_route_pickup')).toBe(true);
    expect(isRiderChatStatusOpen('rto_in_progress')).toBe(true);
    expect(isRiderChatStatusOpen('delivered')).toBe(false);
    expect(maskedCallPurposeForStatus('en_route_pickup')).toBe('pickup');
    expect(maskedCallPurposeForStatus('in_transit')).toBe('drop');
    expect(maskedCallPurposeForStatus('unknown')).toBe('support');
    expect(riderChatSenderLabel('rider')).toBe('You');
    expect(riderChatSenderLabel('customer')).toBe('Customer');

    const fetchMock = vi.fn(async (url: string, init: any) => {
      if (url.endsWith('/rider/jobs/job_1/chat') && init.method === 'GET') {
        return new Response(
          JSON.stringify({
            messages: [
              {
                messageId: 'msg_1',
                jobId: 'job_1',
                senderRole: 'rider',
                text: 'At the gate',
                createdAt: '2026-12-19T10:00:00.000Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/rider/jobs/job_1/chat') && init.method === 'POST') {
        return new Response(
          JSON.stringify({
            messageId: 'msg_2',
            jobId: 'job_1',
            senderRole: 'rider',
            text: 'Reached the gate',
            quickReply: 'At the gate',
            createdAt: '2026-12-19T10:01:00.000Z',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/rider/jobs/job_1/call-session') && init.method === 'POST') {
        return new Response(
          JSON.stringify({
            callSessionId: 'call_1',
            maskedNumber: '+910000000000',
            expiresAt: '2026-12-19T10:15:00.000Z',
            purpose: 'pickup',
            provider: 'stub-masked-call',
            devMode: true,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ code: 'NOT_FOUND', message: 'not mocked' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const token = 'rider-token';

    const thread = await riderJobFlowApi.getChatThread(token, 'job_1');
    expect(thread.messages).toHaveLength(1);
    const getCall = fetchMock.mock.calls.find(
      (call) => String(call[0]).endsWith('/rider/jobs/job_1/chat') && call[1].method === 'GET',
    )!;
    expect(getCall[1]).toMatchObject({
      headers: expect.objectContaining({ Authorization: 'Bearer rider-token' }),
    });

    const sent = await riderJobFlowApi.sendChatMessage(
      token,
      'job_1',
      { text: 'Reached the gate', quickReply: 'At the gate' },
      'idem-chat-1',
    );
    expect(sent).toMatchObject({ messageId: 'msg_2', senderRole: 'rider', text: 'Reached the gate' });
    const postChat = fetchMock.mock.calls.find(
      (call) => String(call[0]).endsWith('/rider/jobs/job_1/chat') && call[1].method === 'POST',
    )!;
    expect(postChat[1]).toMatchObject({
      method: 'POST',
      headers: expect.objectContaining({
        Authorization: 'Bearer rider-token',
        'Idempotency-Key': 'idem-chat-1',
      }),
    });
    expect(JSON.parse(postChat[1].body)).toEqual({ text: 'Reached the gate', quickReply: 'At the gate' });

    const callSession = await riderJobFlowApi.createCallSession(
      token,
      'job_1',
      { purpose: 'pickup' },
      'idem-call-1',
    );
    expect(callSession).toMatchObject({
      callSessionId: 'call_1',
      maskedNumber: '+910000000000',
      devMode: true,
    });
    const postCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).endsWith('/rider/jobs/job_1/call-session'),
    )!;
    expect(postCall[1]).toMatchObject({
      method: 'POST',
      headers: expect.objectContaining({
        Authorization: 'Bearer rider-token',
        'Idempotency-Key': 'idem-call-1',
      }),
    });
    expect(JSON.parse(postCall[1].body)).toEqual({ purpose: 'pickup' });
  });
});
