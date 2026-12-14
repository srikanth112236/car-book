import { BadRequestException } from '@nestjs/common';
import { RateCardService } from './rate-card.service';
import { PricingService } from './pricing.service';
import { BookingTemplateService } from './booking-templates.service';

function makeRateCards() {
  return new RateCardService({} as any, new PricingService());
}

describe('RateCardService', () => {
  const svc = makeRateCards();
  const card = {
    _id: 'rc1',
    name: 'Truck trip card',
    assetClass: 'truck',
    rules: [
      {
        unit: 'trip',
        baseRate: 5000,
        minUnits: 1,
        includedUnits: 0,
        extraKmRate: 0,
        extraHourRate: 0,
        driverBatta: 500,
        nightHalt: 0,
        mobilisation: 0,
      },
      {
        unit: 'ton',
        baseRate: 900,
        minUnits: 5,
        includedUnits: 0,
        extraKmRate: 0,
        extraHourRate: 0,
        driverBatta: 0,
        nightHalt: 0,
        mobilisation: 0,
      },
    ],
  };

  it('quotes the requested unit and enforces the minimum', () => {
    const result = svc.quote(
      { companyId: 'c1', assetClass: 'truck', rateUnit: 'ton', units: 2, taxRate: 0 },
      card,
    );
    expect(result.ruleUnit).toBe('ton');
    expect(result.lineItems[0].amount).toBe(4500); // 5 ton minimum × ₹900
    expect(result.rateCardId).toBe('rc1');
  });

  it('falls back to the first rule and adds driver batta', () => {
    const result = svc.quote(
      { companyId: 'c1', assetClass: 'truck', taxRate: 0 },
      card,
    );
    expect(result.ruleUnit).toBe('trip');
    expect(result.subtotal).toBe(5500);
  });

  it('rejects a card with no rules', () => {
    expect(() =>
      svc.quote({ companyId: 'c1', assetClass: 'truck', taxRate: 0 }, { _id: 'x', rules: [] }),
    ).toThrow(BadRequestException);
  });
});

describe('BookingTemplateService', () => {
  const svc = new BookingTemplateService();

  it('rejects a bus booking without a manifest', () => {
    expect(() =>
      svc.validate('bus', { trip: { pickup: 'A', drop: 'B', passengers: 2 } }),
    ).toThrow(/manifest/i);
  });

  it('rejects a bus manifest that does not match declared passengers', () => {
    expect(() =>
      svc.validate('bus', {
        trip: { pickup: 'A', drop: 'B', passengers: 3 },
        manifest: [{ name: 'One' }, { name: 'Two' }],
      }),
    ).toThrow(/manifest has 2 entries but 3 passengers/i);
  });

  it('accepts a bus booking with a complete manifest', () => {
    const template = svc.validate('bus', {
      trip: { pickup: 'A', drop: 'B', passengers: 2 },
      manifest: [{ name: 'One' }, { name: 'Two' }],
    });
    expect(template.code).toBe('bus_route');
  });

  it('requires truck consignor, consignee and load type', () => {
    expect(() => svc.validate('truck', { trip: { pickup: 'A', drop: 'B' } })).toThrow(
      /consignor/i,
    );
    const template = svc.validate('truck', {
      trip: { pickup: 'A', drop: 'B', consignor: 'X', consignee: 'Y', loadType: 'FMCG' },
    });
    expect(template.code).toBe('truck_trip');
  });

  it('requires a project site for JCB and crane', () => {
    expect(() => svc.validate('jcb', { trip: { pickup: 'A', drop: 'B' } })).toThrow(/site/i);
    expect(
      svc.validate('crane', { projectSiteId: 'site1', trip: { pickup: 'A', drop: 'B' } }).code,
    ).toBe('crane_lift');
  });

  it('leaves legacy car bookings unchanged', () => {
    const template = svc.validate('car', { trip: { pickup: 'A', drop: 'B' } });
    expect(template.code).toBe('car_self_drive');
  });

  it('allows a local/hourly car trip without a drop point', () => {
    expect(() =>
      svc.validate('car', { bookingType: 'hourly', trip: { pickup: 'A' } }),
    ).not.toThrow();
    expect(() =>
      svc.validate('car', { bookingType: 'one-way', trip: { pickup: 'A' } }),
    ).toThrow(/drop/i);
  });
});
