import { BadRequestException } from '@nestjs/common';
import { InspectionsService } from './inspections.service';

function makeService(inspection: any, booking: any) {
  const bookings: any = {
    findById: jest.fn().mockResolvedValue(booking),
  };
  const inspections: any = {
    findById: jest.fn().mockResolvedValue(inspection),
    updateOne: jest.fn().mockResolvedValue({ matchedCount: 1, modifiedCount: 1 }),
  };
  const auditLog = { write: jest.fn().mockResolvedValue(undefined) };
  const events = { publish: jest.fn() };
  const service = new InspectionsService(
    inspections,
    {} as any,
    bookings,
    {} as any,
    {} as any,
    {} as any,
    auditLog as any,
    events as any,
    {} as any,
    { transition: jest.fn().mockResolvedValue(booking) } as any,
  );
  return { service, auditLog, events };
}

const user: any = {
  sub: 'user_1',
  companyId: 'comp_test',
  branchIds: ['branch_1'],
  allBranches: false,
};

function inspectionRow(status = 'submitted'): any {
  return {
    _id: 'insp_1',
    companyId: 'comp_test',
    branchId: 'branch_1',
    bookingId: 'booking_1',
    type: 'pickup',
    status,
    checklist: { photoRefs: ['/uploads/a.jpg'], videoRef: '/uploads/a.mp4', lights: true },
    media: {},
    supplementalMerges: [],
    markModified: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined),
  };
}

function bookingRow(): any {
  return {
    _id: 'booking_1',
    companyId: 'comp_test',
    branchId: 'branch_1',
    bookingNumber: 'BK-1',
    status: 'Ride Started',
    pickupHandover: { status: 'submitted', photos: ['/uploads/a.jpg'], videoRef: '/uploads/a.mp4' },
    markModified: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined),
  };
}

describe('Inspection supplemental evidence merge', () => {
  it('adds only new evidence and leaves the submitted record under review', async () => {
    const inspection = inspectionRow();
    const booking = bookingRow();
    const { service, auditLog, events } = makeService(inspection, booking);

    const result = await service.mergeSupplementalEvidence(user, 'insp_1', {
      photoRefs: ['/uploads/a.jpg', '/uploads/b.jpg'],
      videoRef: '/uploads/b.mp4',
      sourceQueueKey: 'queue-1',
      fields: {
        checklist: { damageNote: 'Small kerb mark' },
        notes: 'Added from the offline queue',
        odometer: 15230,
      },
    });

    expect(result).toMatchObject({
      merged: true,
      addedPhotos: 1,
      videoMerged: true,
      fieldsMerged: 3,
      totalPhotos: 2,
    });
    expect(inspection.status).toBe('submitted');
    expect(inspection.checklist.photoRefs).toEqual(['/uploads/a.jpg', '/uploads/b.jpg']);
    expect(inspection.checklist.lights).toBe(true);
    expect(inspection.checklist.damageNote).toBe('Small kerb mark');
    expect(inspection.checklist.videoRef).toBe('/uploads/b.mp4');
    expect(inspection.supplementalMerges).toHaveLength(1);
    expect(inspection.supplementalMerges[0].hash).toBeTruthy();
    expect(inspection.supplementalMerges[0].fields).toEqual(
      expect.arrayContaining(['checklist.damageNote', 'notes', 'odometer']),
    );
    expect(booking.pickupHandover.photos).toEqual(['/uploads/a.jpg', '/uploads/b.jpg']);
    expect(booking.pickupHandover.videoRef).toBe('/uploads/b.mp4');
    expect(booking.pickupHandover.notes).toBe('Added from the offline queue');
    expect(booking.pickupHandover.odometer).toBe(15230);
    expect(auditLog.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'inspection.supplemental_evidence.merged' }),
    );
    expect(events.publish).toHaveBeenCalledWith(
      'inspection.supplemented',
      'comp_test',
      expect.objectContaining({ addedPhotos: 1, videoMerged: true }),
    );
  });

  it('refuses to merge evidence after approval', async () => {
    const { service } = makeService(inspectionRow('approved'), bookingRow());
    await expect(
      service.mergeSupplementalEvidence(user, 'insp_1', { photoRefs: ['/uploads/b.jpg'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses to merge if the record stopped waiting for approval during the request', async () => {
    const inspection = inspectionRow();
    const { service } = makeService(inspection, bookingRow());
    (service as any).inspections.updateOne.mockResolvedValue({ matchedCount: 0, modifiedCount: 0 });
    await expect(
      service.mergeSupplementalEvidence(user, 'insp_1', { photoRefs: ['/uploads/b.jpg'] }),
    ).rejects.toThrow('no longer waiting for approval');
  });

  it('is a no-op when all evidence is already present', async () => {
    const inspection = inspectionRow();
    const { service } = makeService(inspection, bookingRow());
    const result = await service.mergeSupplementalEvidence(user, 'insp_1', {
      photoRefs: ['/uploads/a.jpg'],
      videoRef: '/uploads/a.mp4',
    });
    expect(result).toMatchObject({ merged: false, addedPhotos: 0, videoMerged: false });
    expect(inspection.save).not.toHaveBeenCalled();
  });
});
