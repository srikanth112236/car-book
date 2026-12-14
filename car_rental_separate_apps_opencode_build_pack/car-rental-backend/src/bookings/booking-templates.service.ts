import { BadRequestException, Injectable } from '@nestjs/common';

export interface BookingTemplate {
  code: string;
  label: string;
  assetClass: string;
  description: string;
  requiredTripFields: string[];
  manifestRequired?: boolean;
  siteRequired?: boolean;
  stopsAllowed?: boolean;
  rateUnits: string[];
}

export const BOOKING_TEMPLATES: BookingTemplate[] = [
  {
    code: 'car_self_drive',
    label: 'Car · Self-drive',
    assetClass: 'car',
    description: 'Pickup/drop, dates, km cap, KYC and deposit.',
    requiredTripFields: ['pickup', 'drop'],
    stopsAllowed: true,
    rateUnits: ['hour', 'day', 'km', 'week', 'month'],
  },
  {
    code: 'car_chauffeur',
    label: 'Car · Chauffeur',
    assetClass: 'car',
    description: 'Package hours/km with driver batta and night halt.',
    requiredTripFields: ['pickup', 'drop'],
    stopsAllowed: true,
    rateUnits: ['hour', 'day', 'km'],
  },
  {
    code: 'bike_self_drive',
    label: 'Bike · Self-drive',
    assetClass: 'bike',
    description: 'Hour/day rental with helmet and km cap.',
    requiredTripFields: ['pickup', 'drop'],
    rateUnits: ['hour', 'day', 'km'],
  },
  {
    code: 'three_wheeler_hop',
    label: 'Auto / 3W · Short hop',
    assetClass: 'threeWheeler',
    description: 'Passenger or goods short-hop trip.',
    requiredTripFields: ['pickup', 'drop'],
    rateUnits: ['hour', 'day', 'km', 'trip'],
  },
  {
    code: 'tempo_group',
    label: 'Tempo / Traveller · Group',
    assetClass: 'tempo',
    description: 'Group trip with stops, luggage and driver batta.',
    requiredTripFields: ['pickup', 'drop'],
    stopsAllowed: true,
    rateUnits: ['day', 'km'],
  },
  {
    code: 'bus_route',
    label: 'Bus / Coach · Route',
    assetClass: 'bus',
    description: 'Route, stops, passenger manifest and conductor.',
    requiredTripFields: ['pickup', 'drop'],
    manifestRequired: true,
    stopsAllowed: true,
    rateUnits: ['day', 'km', 'month'],
  },
  {
    code: 'truck_trip',
    label: 'Truck / Lorry · Trip',
    assetClass: 'truck',
    description: 'Consignor, consignee, load type and trip pricing.',
    requiredTripFields: ['pickup', 'drop', 'consignor', 'consignee', 'loadType'],
    stopsAllowed: true,
    rateUnits: ['trip', 'ton', 'km'],
  },
  {
    code: 'trailer_trip',
    label: 'Trailer · Trip',
    assetClass: 'trailer',
    description: 'Tractor pairing, container and detention.',
    requiredTripFields: ['pickup', 'drop'],
    rateUnits: ['trip', 'day'],
  },
  {
    code: 'equipment_hourly',
    label: 'Equipment · Hourly / site',
    assetClass: 'jcb',
    description: 'Project site, minimum hours and mobilisation.',
    requiredTripFields: ['site'],
    siteRequired: true,
    rateUnits: ['hour', 'day'],
  },
  {
    code: 'crane_lift',
    label: 'Crane · Lift / hourly',
    assetClass: 'crane',
    description: 'Project site, lift plan, crew and mobilisation.',
    requiredTripFields: ['site'],
    siteRequired: true,
    rateUnits: ['hour', 'lift'],
  },
  {
    code: 'equipment_site',
    label: 'Other equipment · Site',
    assetClass: 'equipment',
    description: 'Site deployment with hourly/day metering.',
    requiredTripFields: ['site'],
    siteRequired: true,
    rateUnits: ['hour', 'day'],
  },
];

@Injectable()
export class BookingTemplateService {
  list(assetClass?: string) {
    return assetClass ? BOOKING_TEMPLATES.filter((t) => t.assetClass === assetClass) : BOOKING_TEMPLATES;
  }

  forAssetClass(assetClass: string): BookingTemplate {
    const found = BOOKING_TEMPLATES.find((t) => t.assetClass === assetClass);
    return found ?? BOOKING_TEMPLATES[0];
  }

  /**
   * Validate a booking/quote against its class template.
   * Throws BadRequestException with a precise, user-facing message.
   */
  validate(assetClass: string, dto: any): BookingTemplate {
    const template = this.forAssetClass(assetClass);
    const trip = dto?.trip ?? {};
    const missing: string[] = [];
    const localTrip = ['local package', 'hourly'].includes(
      String(dto?.bookingType || '').toLowerCase(),
    );
    const localDropOptional = localTrip && ['car', 'bike', 'threeWheeler'].includes(assetClass);

    for (const field of template.requiredTripFields) {
      if (field === 'drop' && localDropOptional) continue;
      if (field === 'site') {
        const site = dto?.projectSiteId || trip.site || trip.siteName || trip.siteAddress;
        if (!site) missing.push('project site');
        continue;
      }
      const value = trip[field];
      if (value === undefined || value === null || String(value).trim() === '') {
        missing.push(field === 'loadType' ? 'load type' : field);
      }
    }

    const manifest = dto?.manifest ?? trip.manifest;
    if (template.manifestRequired) {
      if (!Array.isArray(manifest) || manifest.length === 0) {
        missing.push('passenger manifest');
      } else {
        const passengers = Number(trip.passengers);
        if (Number.isFinite(passengers) && passengers > 0 && passengers !== manifest.length) {
          throw new BadRequestException(
            `Passenger manifest has ${manifest.length} entries but ${passengers} passengers were declared`,
          );
        }
      }
    }

    if (missing.length) {
      throw new BadRequestException(
        `${template.label} requires: ${[...new Set(missing)].join(', ')}`,
      );
    }

    const stops = dto?.stops ?? trip.stops;
    if (stops !== undefined && !Array.isArray(stops)) {
      throw new BadRequestException('stops must be a list');
    }

    return template;
  }

  /** Map a legacy vehicle category to an asset class. */
  classFromCategory(category?: string): string {
    const raw = String(category || '').toLowerCase();
    if (raw.includes('bike') || raw.includes('scooter')) return 'bike';
    if (raw.includes('auto') || raw.includes('3w')) return 'threeWheeler';
    if (raw.includes('tempo') || raw.includes('traveller')) return 'tempo';
    if (raw.includes('bus')) return 'bus';
    if (raw.includes('truck') || raw.includes('lorry')) return 'truck';
    if (raw.includes('trailer')) return 'trailer';
    if (raw.includes('jcb') || raw.includes('excavator')) return 'jcb';
    if (raw.includes('crane')) return 'crane';
    if (raw.includes('equipment')) return 'equipment';
    return 'car';
  }
}
