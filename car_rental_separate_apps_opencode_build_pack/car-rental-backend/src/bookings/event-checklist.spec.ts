import {
  defaultEventChecklist,
  eventChecklistProgress,
  isEventBooking,
  mergeDefaultEventChecklist,
  sanitizeEventChecklist,
} from './event-checklist';

describe('event checklist helpers (Phase 9)', () => {
  it('identifies wedding/event bookings and seeds a default checklist', () => {
    expect(isEventBooking({ rentalModel: 'wedding' })).toBe(true);
    expect(isEventBooking({ tripType: 'event' })).toBe(true);
    expect(isEventBooking({ tripType: 'Wedding & Events' })).toBe(true);
    expect(isEventBooking({ rentalModel: 'corporate', tripType: 'corporate-daily' })).toBe(false);
    const defaults = defaultEventChecklist();
    expect(defaults).toHaveLength(6);
    expect(defaults[0]).toEqual({ id: 'evt-1', label: 'Confirm event venue, date and timing', done: false });
    expect(defaults.every((item) => item.done === false)).toBe(true);
  });

  it('computes progress', () => {
    expect(eventChecklistProgress([])).toEqual({ total: 0, done: 0, percent: 0 });
    expect(eventChecklistProgress([{ done: true }, { done: false }, { done: true }, { done: false }])).toEqual({
      total: 4,
      done: 2,
      percent: 50,
    });
  });

  it('sanitises replacements, preserves completion metadata and records new completions', () => {
    const now = new Date('2026-12-17T10:00:00.000Z');
    const existing = [
      { id: 'evt-1', label: 'Venue confirmed', done: true, doneAt: '2026-12-16T09:00:00.000Z', doneBy: 'u-1' },
      { id: 'evt-2', label: 'Guests', done: false },
    ];
    const saved = sanitizeEventChecklist(
      [
        { id: 'evt-1', label: '  Venue confirmed  ', done: true },
        { id: 'evt-2', label: 'Guests', done: true },
        { label: '  Fireworks permit  ', done: false },
      ],
      existing,
      'u-2',
      now,
    );
    expect(saved).toHaveLength(3);
    expect(saved[0]).toEqual({
      id: 'evt-1',
      label: 'Venue confirmed',
      done: true,
      doneAt: '2026-12-16T09:00:00.000Z',
      doneBy: 'u-1',
    });
    expect(saved[1]).toEqual({
      id: 'evt-2',
      label: 'Guests',
      done: true,
      doneAt: now.toISOString(),
      doneBy: 'u-2',
    });
    expect(saved[2].label).toBe('Fireworks permit');
    expect(saved[2].done).toBe(false);
    expect(saved[2].id).toMatch(/^evt-/);
    // Unticking clears completion metadata.
    const unticked = sanitizeEventChecklist([{ id: 'evt-1', label: 'Venue confirmed', done: false }], saved, 'u-2', now);
    expect(unticked[0]).toEqual({ id: 'evt-1', label: 'Venue confirmed', done: false });
  });

  it('rejects malformed checklists and bounds length', () => {
    expect(() => sanitizeEventChecklist('nope')).toThrow(/must be an array/);
    expect(() => sanitizeEventChecklist([{ label: '   ', done: false }])).toThrow(/needs a label/);
    expect(() => sanitizeEventChecklist(['bad'])).toThrow(/invalid/);
    expect(() =>
      sanitizeEventChecklist(Array.from({ length: 41 }, (_, index) => ({ label: `Item ${index}`, done: false }))),
    ).toThrow(/cannot exceed 40/);
  });

  it('merges missing defaults without duplicating labels or ids', () => {
    const merged = mergeDefaultEventChecklist([
      { id: 'evt-1', label: 'Confirm event venue, date and timing', done: true, doneAt: '2026-12-16T09:00:00.000Z' },
      { id: 'custom-1', label: 'Fireworks permit', done: false },
    ]);
    expect(merged).toHaveLength(7);
    expect(merged.filter((item) => item.label === 'Confirm event venue, date and timing')).toHaveLength(1);
    expect(merged.find((item) => item.id === 'custom-1')?.label).toBe('Fireworks permit');
    expect(new Set(merged.map((item) => item.id)).size).toBe(merged.length);
  });
});
