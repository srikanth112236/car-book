import { validateExtraction } from './ai.provider';

describe('validateExtraction', () => {
  it('accepts a valid extraction', () => {
    const out = validateExtraction({
      intent: 'booking_inquiry',
      confidence: 0.94,
      trip: { pickup: 'Hyderabad Airport', drop: 'Vijayawada', passengers: 4 },
      summary: 'Customer needs an SUV for airport transfer.',
      suggestedResponse: 'Hello!',
      leadScore: 80,
    });
    expect(out.intent).toBe('booking_inquiry');
    expect(out.trip.pickup).toBe('Hyderabad Airport');
    expect(out.leadScore).toBe(80);
  });

  it('rejects missing summary', () => {
    expect(() => validateExtraction({ intent: 'x', confidence: 0.5, trip: {} })).toThrow();
  });

  it('rejects out-of-range confidence', () => {
    expect(() =>
      validateExtraction({ intent: 'x', confidence: 5, trip: {}, summary: 's' }),
    ).toThrow();
  });

  it('rejects non-object output', () => {
    expect(() => validateExtraction(null)).toThrow();
    expect(() => validateExtraction('hello')).toThrow();
  });
});
