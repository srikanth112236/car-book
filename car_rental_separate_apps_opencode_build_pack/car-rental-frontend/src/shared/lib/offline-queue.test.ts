import { describe, expect, it } from 'vitest';
import {
  inspectionQueueKey,
  isLocalMediaUrl,
  mergeQueuedPayload,
  queuedMediaBytes,
  queuedMediaCount,
  type QueuedInspection,
} from '@/shared/lib/offline-queue';

function entry(overrides: Partial<QueuedInspection['payload']> = {}): QueuedInspection {
  return {
    key: 'k',
    companyId: 'comp_test',
    userId: 'user_1',
    bookingId: 'booking_1',
    bookingNumber: 'BK-1',
    type: 'pickup',
    payload: {
      checklist: {},
      photoRefs: [],
      photoDataUrls: [],
      qrPurpose: 'pickup',
      scannedAt: new Date().toISOString(),
      ...overrides,
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    attempts: 0,
  };
}

describe('offline queue media', () => {
  it('counts blob photos and video', () => {
    const row = entry({
      photoBlobs: [new Blob(['abc']), new Blob(['de'])],
      videoBlob: new Blob(['12345']),
    });
    expect(queuedMediaCount(row)).toBe(3);
    expect(queuedMediaBytes(row)).toBe(10);
  });

  it('still counts legacy base64 media', () => {
    const row = entry({
      photoDataUrls: ['data:image/jpeg;base64,AAAA'],
      videoDataUrl: 'data:video/webm;base64,AAAAAA==',
    });
    expect(queuedMediaCount(row)).toBe(2);
    expect(queuedMediaBytes(row)).toBeGreaterThan(0);
  });

  it('builds a stable queue key', () => {
    expect(
      inspectionQueueKey({
        companyId: 'comp_test',
        userId: 'user_1',
        bookingId: 'booking_1',
        type: 'return',
      }),
    ).toBe('comp_test:user_1:booking_1:return');
  });

  it('recognises both data and object URLs as local media', () => {
    expect(isLocalMediaUrl('data:image/jpeg;base64,AAAA')).toBe(true);
    expect(isLocalMediaUrl('blob:https://app.example.com/id')).toBe(true);
    expect(isLocalMediaUrl('/uploads/photo.jpg')).toBe(false);
    expect(isLocalMediaUrl(undefined)).toBe(false);
  });

  it('merges repeated offline saves, keeps media once, and records differing values', async () => {
    const photo = new Blob(['same-photo'], { type: 'image/jpeg' });
    const result = await mergeQueuedPayload(
      entry({
        odometer: 100,
        notes: 'First note',
        checklist: { lights: true, tyres: 'ok' },
        photoBlobs: [photo],
      }).payload,
      entry({
        odometer: 120,
        notes: 'Second note',
        checklist: { lights: false, brakes: true },
        photoBlobs: [new Blob(['same-photo'], { type: 'image/jpeg' })],
      }).payload,
    );

    expect(result.payload.odometer).toBe(120);
    expect(result.payload.notes).toBe('Second note');
    expect(result.payload.checklist).toEqual({ lights: false, tyres: 'ok', brakes: true });
    expect(result.payload.photoBlobs).toHaveLength(1);
    expect(result.conflicts.map((row) => row.field)).toEqual(
      expect.arrayContaining(['odometer', 'notes', 'checklist.lights']),
    );
  });
});
