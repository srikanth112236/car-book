import { validateSchema } from './asset-class-registry.service';

describe('Asset class schema validation', () => {
  const busSchema = {
    type: 'object',
    required: ['seats', 'seatLayout', 'permitType'],
    properties: {
      seats: { type: 'number', minimum: 10, maximum: 60 },
      seatLayout: { type: 'string', enum: ['2x2', '3x2', 'sleeper', 'mixed'] },
      permitType: { type: 'string', enum: ['contract', 'stage'] },
      ac: { type: 'boolean' },
      attachments: { type: 'array', items: { type: 'string' } },
    },
  };

  it('accepts a valid bus payload', () => {
    expect(
      validateSchema(busSchema, {
        seats: 32,
        seatLayout: '2x2',
        permitType: 'contract',
        ac: true,
        attachments: ['pa', 'mic'],
      }),
    ).toEqual([]);
  });

  it('reports required fields, ranges and enums', () => {
    const errors = validateSchema(busSchema, { seats: 5, seatLayout: 'sofa', permitType: 'nope' });
    expect(errors.join(' ')).toContain('seats must be ≥ 10');
    expect(errors.join(' ')).toContain('seatLayout must be one of');
    expect(errors.join(' ')).toContain('permitType must be one of');
  });

  it('reports missing required fields', () => {
    const errors = validateSchema(busSchema, {});
    expect(errors).toEqual([
      'seats is required',
      'seatLayout is required',
      'permitType is required',
    ]);
  });

  it('rejects wrong scalar types', () => {
    const errors = validateSchema(busSchema, {
      seats: 'many',
      seatLayout: 22,
      permitType: 'contract',
      ac: 'yes',
    });
    expect(errors.join(' ')).toContain('seats must be a number');
    expect(errors.join(' ')).toContain('seatLayout must be text');
    expect(errors.join(' ')).toContain('ac must be true or false');
  });

  it('validates array item enums', () => {
    const schema = {
      type: 'object',
      properties: { attachments: { type: 'array', items: { enum: ['bucket', 'breaker'] } } },
    };
    const errors = validateSchema(schema, { attachments: ['bucket', 'drill'] });
    expect(errors.join(' ')).toContain("invalid value 'drill'");
  });
});
