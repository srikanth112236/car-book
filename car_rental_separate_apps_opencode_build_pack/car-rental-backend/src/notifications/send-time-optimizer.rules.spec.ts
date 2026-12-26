import {
  computeBestSendHour,
  createEmptyHistogram,
  isWithinStoWindow,
  recordStoEvent,
} from './send-time-optimizer.rules';

describe('send-time-optimizer.rules (Phase R1)', () => {
  it('falls back to default peak hour when samples are below threshold', () => {
    let h = createEmptyHistogram();
    h = recordStoEvent(h, 9, 'open');
    h = recordStoEvent(h, 9, 'open');
    const res = computeBestSendHour(h, { defaultPeakHour: 18, minSamples: 5 });
    expect(res.confidence).toBe('fallback');
    expect(res.bestHour).toBe(18);
    expect(res.totalSamples).toBe(2);
  });

  it('weights bookings 3x over opens and excludes quiet hours', () => {
    let h = createEmptyHistogram();
    // 5 opens at 10 AM = score 5
    for (let i = 0; i < 5; i++) h = recordStoEvent(h, 10, 'open');
    // 2 bookings at 19 PM = score 6
    h = recordStoEvent(h, 19, 'book');
    h = recordStoEvent(h, 19, 'book');
    // 10 bookings at 23 PM (inside quiet hours 22:00-07:00) -> MUST be skipped
    for (let i = 0; i < 10; i++) h = recordStoEvent(h, 23, 'book');

    const res = computeBestSendHour(h, { quietStart: '22:00', quietEnd: '07:00' });
    expect(res.confidence).toBe('learned');
    expect(res.bestHour).toBe(19);
    expect(res.score).toBe(6);
  });

  it('checks circular ±20 min delivery window including midnight wrap', () => {
    expect(isWithinStoWindow(19 * 60 + 15, 19, 20)).toBe(true);
    expect(isWithinStoWindow(19 * 60 + 25, 19, 20)).toBe(false);
    expect(isWithinStoWindow(23 * 60 + 50, 0, 20)).toBe(true);
  });
});
