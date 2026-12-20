import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { riderAvailabilityApi, RiderApiError } from '../api/rider-availability.api';
import { RiderAvailabilityPanel } from '../components/RiderAvailabilityPanel';
import {
  isRiderHeartbeatStale,
  riderAvailabilityActionState,
  riderAvailabilityChecklist,
  riderAvailabilityLabel,
  riderHeartbeatLabel,
} from './rider-availability-view';

const render = (props: Parameters<typeof RiderAvailabilityPanel>[0]) =>
  renderToStaticMarkup(createElement(RiderAvailabilityPanel, props));

const NOW_MS = Date.parse('2026-12-19T10:00:00.000Z');

describe('rider availability view helpers + panel UI (Chunk 5.4)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('labels statuses, heartbeat freshness and onboarding blockers honestly', () => {
    expect(riderAvailabilityLabel('ONLINE')).toBe('Online - accepting offers');
    expect(riderAvailabilityLabel('PAUSED')).toBe('Paused - no new offers');
    expect(riderAvailabilityLabel('SOMETHING_ELSE')).toBe('Status unavailable');

    expect(isRiderHeartbeatStale(undefined, NOW_MS)).toBe(true);
    expect(isRiderHeartbeatStale('not-a-date', NOW_MS)).toBe(true);
    expect(isRiderHeartbeatStale(new Date(NOW_MS - 45_000).toISOString(), NOW_MS)).toBe(false);
    expect(isRiderHeartbeatStale(new Date(NOW_MS - 45_001).toISOString(), NOW_MS)).toBe(true);
    expect(riderHeartbeatLabel(undefined, NOW_MS)).toContain('No GPS heartbeat yet');
    expect(riderHeartbeatLabel(new Date(NOW_MS - 10_000).toISOString(), NOW_MS)).toContain(
      'GPS heartbeat active (10s ago)',
    );
    expect(riderHeartbeatLabel(new Date(NOW_MS - 60_000).toISOString(), NOW_MS)).toContain(
      'auto-offlined',
    );

    expect(
      riderAvailabilityChecklist([
        'DOCUMENT_EXPIRED',
        'SELFIE_VERIFICATION_FAILED',
        'DOCUMENT_EXPIRED',
        'SOME_NEW_CODE',
      ]),
    ).toEqual([
      { code: 'DOCUMENT_EXPIRED', label: 'Renew an expired document before going online' },
      { code: 'SELFIE_VERIFICATION_FAILED', label: 'Shift selfie failed - retake the selfie check' },
      { code: 'SOME_NEW_CODE', label: 'Some new code' },
    ]);
    expect(riderAvailabilityChecklist(undefined)).toEqual([]);

    expect(
      riderAvailabilityActionState({
        status: 'OFFLINE',
        acceptingJobs: false,
        canGoOnline: false,
        checklistCount: 2,
      }),
    ).toMatchObject({
      canGoOnline: false,
      canPause: false,
      canGoOffline: false,
      onlineDisabledReason: 'Resolve 2 checklist items to go online',
    });
    expect(
      riderAvailabilityActionState({
        status: 'ONLINE',
        acceptingJobs: true,
        canGoOnline: true,
      }),
    ).toMatchObject({ canGoOnline: true, canPause: true, canGoOffline: true });
    expect(
      riderAvailabilityActionState({
        status: 'BUSY',
        acceptingJobs: true,
        canGoOnline: true,
      }),
    ).toMatchObject({ canGoOnline: true, canPause: true, canGoOffline: false });
    expect(
      riderAvailabilityActionState({
        status: 'BUSY',
        acceptingJobs: false,
        canGoOnline: true,
      }),
    ).toMatchObject({ canGoOnline: true, canPause: false, canGoOffline: false });
  });

  it('renders checklist blockers, disabled go-online, heartbeat state and accessible controls', () => {
    const html = render({
      me: {
        canGoOnline: false,
        availabilityStatus: 'OFFLINE',
        blockingReasons: ['DOCUMENT_EXPIRED', 'SELFIE_VERIFICATION_REQUIRED'],
      },
      state: { status: 'OFFLINE', acceptingJobs: false, heartbeatAt: null },
      nowMs: NOW_MS,
    });
    expect(html).toContain('data-testid="rider-availability-panel"');
    expect(html).toContain('data-status="OFFLINE"');
    expect(html).toContain('data-accepting-jobs="false"');
    expect(html).toContain('data-can-go-online="false"');
    expect(html).toContain('Offline');
    expect(html).toContain('data-testid="rider-availability-blockers"');
    expect(html).toContain('data-blocker-code="DOCUMENT_EXPIRED"');
    expect(html).toContain('Renew an expired document before going online');
    expect(html).toContain('data-blocker-code="SELFIE_VERIFICATION_REQUIRED"');
    expect(html).toContain('data-testid="rider-heartbeat-status"');
    expect(html).toContain('data-heartbeat-stale="true"');
    expect(html).toContain('No GPS heartbeat yet');
    expect(html).toMatch(/data-testid="rider-go-online"[^>]*\sdisabled=""/);
    expect(html).toContain('Resolve 2 checklist items to go online');
    expect(html).toContain('data-testid="rider-pause-offers"');
    expect(html).toMatch(/data-testid="rider-pause-offers"[^>]*\sdisabled=""/);
    expect(html).toContain('data-testid="rider-go-offline"');
  });

  it('enables resume/pause/offline honestly when checklist passes and shows errors', () => {
    const paused = render({
      me: { canGoOnline: true, availabilityStatus: 'PAUSED', blockingReasons: [] },
      state: {
        status: 'PAUSED',
        acceptingJobs: false,
        heartbeatAt: new Date(NOW_MS - 10_000).toISOString(),
      },
      nowMs: NOW_MS,
      error: 'Cannot reach the rider service. Check your connection and retry.',
    });
    expect(paused).toContain('data-status="PAUSED"');
    expect(paused).toContain('data-can-go-online="true"');
    expect(paused).toContain('Paused - no new offers');
    expect(paused).not.toMatch(/data-testid="rider-go-online"[^>]*\sdisabled=""/);
    expect(paused).toContain('Resume offers');
    expect(paused).toMatch(/data-testid="rider-pause-offers"[^>]*\sdisabled=""/);
    expect(paused).not.toMatch(/data-testid="rider-go-offline"[^>]*\sdisabled=""/);
    expect(paused).toContain('data-heartbeat-stale="false"');
    expect(paused).toContain('GPS heartbeat active (10s ago)');
    expect(paused).toContain('data-testid="rider-availability-error"');
    expect(paused).toContain('role="alert"');

    const online = render({
      me: { canGoOnline: true, availabilityStatus: 'ONLINE', blockingReasons: [] },
      state: {
        status: 'ONLINE',
        acceptingJobs: true,
        heartbeatAt: new Date(NOW_MS - 60_000).toISOString(),
        version: 4,
      },
      nowMs: NOW_MS,
    });
    expect(online).toContain('Online - accepting offers');
    expect(online).toContain('data-heartbeat-stale="true"');
    expect(online).not.toMatch(/data-testid="rider-go-online"[^>]*\sdisabled=""/);
    expect(online).not.toMatch(/data-testid="rider-pause-offers"[^>]*\sdisabled=""/);
    expect(online).not.toMatch(/data-testid="rider-go-offline"[^>]*\sdisabled=""/);
  });

  it('sends rider bearer + Idempotency-Key on shift actions and surfaces checklist errors', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ status: 'ONLINE', acceptingJobs: true, version: 1 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const key = 'rider-avail-test-key';
    const state = await riderAvailabilityApi.goOnline(
      'rider-token',
      { geo: { lat: 12.9716, lng: 77.5946 }, accuracyM: 12 },
      key,
    );
    expect(state).toMatchObject({ status: 'ONLINE', acceptingJobs: true });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/rider/availability/online'),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer rider-token',
          'Idempotency-Key': key,
          'Content-Type': 'application/json',
        }),
      }),
    );

    const deniedFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          code: 'ONLINE_CHECKLIST_FAILED',
          message: 'Rider cannot go online until the onboarding checklist passes',
          blockingReasons: ['DOCUMENT_EXPIRED'],
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', deniedFetch);
    await expect(
      riderAvailabilityApi.goOnline('rider-token', {}, 'rider-avail-denied'),
    ).rejects.toMatchObject({
      name: 'RiderApiError',
      status: 409,
      code: 'ONLINE_CHECKLIST_FAILED',
      payload: { blockingReasons: ['DOCUMENT_EXPIRED'] },
    });
    await expect(
      riderAvailabilityApi.goOnline('rider-token', {}, 'rider-avail-denied'),
    ).rejects.toBeInstanceOf(RiderApiError);
  });
});
