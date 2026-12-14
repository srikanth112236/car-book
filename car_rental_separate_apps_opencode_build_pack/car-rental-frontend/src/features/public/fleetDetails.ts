export interface FleetDetail {
  id: string;
  tagline: string;
  description: string;
  selfDrive: boolean;
  chauffeur: boolean;
  chauffeurPricePerDay: number;
  luggage: string;
  engine: string;
  mileage: string;
  fuelTank?: string;
  idealFor: string[];
  features: string[];
  inclusions: string[];
  addOns: string[];
  gallery: string[];
}

export const FLEET_DETAILS: Record<string, FleetDetail> = {
  'mercedes-s-class': {
    id: 'mercedes-s-class',
    tagline: 'The flagship, with or without a chauffeur.',
    description:
      'The S-Class is the car for arrivals that matter: a board meeting, a wedding, a guest who expects the back seat to be the best seat in the house. Air suspension, a quiet cabin and a chauffeur-ready rear lounge make long city days feel shorter.',
    selfDrive: true,
    chauffeur: true,
    chauffeurPricePerDay: 27499,
    luggage: '3 large bags',
    engine: '3.0L turbo petrol',
    mileage: '10 km/l',
    fuelTank: '76 litres',
    idealFor: ['Executive travel', 'Weddings & events', 'Airport arrivals', 'Guest hosting'],
    features: [
      'Executive rear lounge with climate control',
      'Burmester surround sound',
      'Air suspension with adaptive damping',
      'Panoramic sunroof',
      '360° camera and parking assist',
      'Wireless charging and rear USB-C',
    ],
    inclusions: ['Comprehensive insurance', '24/7 roadside assistance', 'Digital handover checklist', 'Doorstep delivery'],
    addOns: ['Chauffeur', 'Zero-excess cover', 'Child seat', 'Airport meet & greet'],
    gallery: [
      'https://images.unsplash.com/photo-1618843479313-40f8afb4b4d8?auto=format&fit=crop&w=1400&q=85',
      'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1100&q=80',
      'https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=1100&q=80',
    ],
  },
  'bmw-5-series': {
    id: 'bmw-5-series',
    tagline: 'Executive travel, sharpened.',
    description:
      'The 5 Series balances a genuinely comfortable rear seat with the sort of steering feel that makes an early airport run enjoyable. A strong corporate and chauffeur choice when the brief calls for understated luxury.',
    selfDrive: true,
    chauffeur: true,
    chauffeurPricePerDay: 21499,
    luggage: '2 large bags',
    engine: '2.0L turbo petrol',
    mileage: '12 km/l',
    fuelTank: '68 litres',
    idealFor: ['Corporate travel', 'Airport transfers', 'Business meetings', 'Weekend drives'],
    features: [
      'Adaptive cruise control',
      'Vegas leather interior',
      'Live cockpit professional',
      'Wireless Apple CarPlay and Android Auto',
      'Parking assistant plus',
      'Rear climate control',
    ],
    inclusions: ['Comprehensive insurance', '24/7 roadside assistance', 'Digital handover checklist', 'Doorstep delivery'],
    addOns: ['Chauffeur', 'Zero-excess cover', 'Child seat', 'Additional driver'],
    gallery: [
      'https://images.unsplash.com/photo-1555215695-3004980ad54e?auto=format&fit=crop&w=1400&q=85',
      'https://images.unsplash.com/photo-1552519507-da3b142c6e3d?auto=format&fit=crop&w=1100&q=80',
      'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=1100&q=80',
    ],
  },
  'audi-a6': {
    id: 'audi-a6',
    tagline: 'Long-wheelbase calm.',
    description:
      'The A6 L is a quietly capable executive sedan: a long wheelbase, a composed ride and enough rear space for a working passenger. It is the understated option for corporate accounts and long airport transfers.',
    selfDrive: true,
    chauffeur: true,
    chauffeurPricePerDay: 17499,
    luggage: '2 large bags',
    engine: '2.0L turbo petrol',
    mileage: '12 km/l',
    fuelTank: '73 litres',
    idealFor: ['Corporate accounts', 'Guest pickups', 'Airport transfers', 'Long city days'],
    features: [
      'Long wheelbase rear space',
      'Quattro all-wheel drive',
      'Virtual cockpit',
      'Bang & Olufsen sound',
      'Four-zone climate control',
      'Rear sunblinds',
    ],
    inclusions: ['Comprehensive insurance', '24/7 roadside assistance', 'Digital handover checklist', 'Corporate billing'],
    addOns: ['Chauffeur', 'Zero-excess cover', 'Child seat', 'Airport meet & greet'],
    gallery: [
      'https://images.unsplash.com/photo-1606664515524-ed2f786a0bd6?auto=format&fit=crop&w=1400&q=85',
      'https://images.unsplash.com/photo-1503736334956-4c8f8e92946d?auto=format&fit=crop&w=1100&q=80',
      'https://images.unsplash.com/photo-1542282088-72c9c27ed0cd?auto=format&fit=crop&w=1100&q=80',
    ],
  },
  'toyota-fortuner': {
    id: 'toyota-fortuner',
    tagline: 'Seven seats, zero drama.',
    description:
      'The Fortuner is the default answer for family trips, hill routes and anyone who would rather not worry about the road surface. High ground clearance, a strong diesel engine and a third row that is genuinely usable.',
    selfDrive: true,
    chauffeur: true,
    chauffeurPricePerDay: 10499,
    luggage: '4 large bags',
    engine: '2.8L turbo diesel',
    mileage: '12 km/l',
    fuelTank: '80 litres',
    idealFor: ['Family holidays', 'Hill routes', 'Outstation trips', 'Group airport runs'],
    features: [
      '7 seats with a usable third row',
      '4x4 capability',
      'Hill assist and descent control',
      'Apple CarPlay and Android Auto',
      'Cruise control',
      'Roof rails and large boot',
    ],
    inclusions: ['Comprehensive insurance', '24/7 roadside assistance', 'Digital handover checklist', 'Outstation support'],
    addOns: ['Chauffeur', 'Child seat', 'Outstation permit', 'Extra km pack'],
    gallery: [
      'https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?auto=format&fit=crop&w=1400&q=85',
      'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1100&q=80',
      'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1100&q=80',
    ],
  },
  'hyundai-ioniq': {
    id: 'hyundai-ioniq',
    tagline: 'Silent city miles.',
    description:
      'The Ioniq 5 is the quiet, quick and genuinely practical electric choice. A flat floor, a generous cabin and fast charging make it a natural fit for city days and airport runs.',
    selfDrive: true,
    chauffeur: true,
    chauffeurPricePerDay: 8999,
    luggage: '2 large bags',
    engine: 'Electric · 72.6 kWh',
    mileage: '450 km range',
    fuelTank: 'Ultra-fast DC charging',
    idealFor: ['City driving', 'Airport runs', 'Zero-emission trips', 'Technology-minded guests'],
    features: [
      '450 km claimed range',
      '800V ultra-fast charging',
      'Flat-floor cabin',
      'Vehicle-to-load power outlet',
      'Highway driving assist',
      'Solar roof',
    ],
    inclusions: ['Comprehensive insurance', '24/7 roadside assistance', 'Digital handover checklist', 'Charging guidance'],
    addOns: ['Chauffeur', 'Zero-excess cover', 'Child seat', 'Portable charger'],
    gallery: [
      'https://images.unsplash.com/photo-1580273916550-e323be2ae537?auto=format&fit=crop&w=1400&q=85',
      'https://images.unsplash.com/photo-1593941707882-a5bba14938c7?auto=format&fit=crop&w=1100&q=80',
      'https://images.unsplash.com/photo-1552519507-da3b142c6e3d?auto=format&fit=crop&w=1100&q=80',
    ],
  },
  'honda-city': {
    id: 'honda-city',
    tagline: 'The everyday favourite.',
    description:
      'The City is the car most customers should start with: easy to drive, easy to park, generous rear space and a boot that handles a real weekender. A sharp city sedan without the fuss.',
    selfDrive: true,
    chauffeur: true,
    chauffeurPricePerDay: 5999,
    luggage: '2 large bags',
    engine: '1.5L petrol',
    mileage: '18 km/l',
    fuelTank: '40 litres',
    idealFor: ['City errands', 'Airport runs', 'Business meetings', 'Weekend escapes'],
    features: [
      'Sunroof',
      'LaneWatch camera',
      'Wireless Apple CarPlay',
      'Rear AC vents',
      'Cruise control',
      'Large 506-litre boot',
    ],
    inclusions: ['Comprehensive insurance', '24/7 roadside assistance', 'Digital handover checklist', 'Doorstep delivery'],
    addOns: ['Chauffeur', 'Zero-excess cover', 'Child seat', 'Additional driver'],
    gallery: [
      'https://images.unsplash.com/photo-1502877338535-766e1452684a?auto=format&fit=crop&w=1400&q=85',
      'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=1100&q=80',
      'https://images.unsplash.com/photo-1494976388531-d1058494cdd8?auto=format&fit=crop&w=1100&q=80',
    ],
  },
  'toyota-innova': {
    id: 'toyota-innova',
    tagline: 'Room for the whole trip.',
    description:
      'The Innova Crysta is the family workhorse: seven seats, a big boot and a diesel engine that shrugs off long days. Choose it when the priority is everyone travelling together, comfortably.',
    selfDrive: true,
    chauffeur: true,
    chauffeurPricePerDay: 7499,
    luggage: '3 large bags',
    engine: '2.4L diesel',
    mileage: '15 km/l',
    fuelTank: '55 litres',
    idealFor: ['Family holidays', 'Group airport runs', 'Outstation trips', 'Guest shuttles'],
    features: [
      '7 comfortable seats',
      'Large boot with third row folded',
      'Rear AC vents',
      'Touchscreen infotainment',
      'Cruise control',
      'Captain seats on select trims',
    ],
    inclusions: ['Comprehensive insurance', '24/7 roadside assistance', 'Digital handover checklist', 'Outstation support'],
    addOns: ['Chauffeur', 'Child seat', 'Outstation permit', 'Extra km pack'],
    gallery: [
      'https://images.unsplash.com/photo-1494976388531-d1058494cdd8?auto=format&fit=crop&w=1400&q=85',
      'https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?auto=format&fit=crop&w=1100&q=80',
      'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1100&q=80',
    ],
  },
  'range-rover-sport': {
    id: 'range-rover-sport',
    tagline: 'Presence, everywhere.',
    description:
      'The Range Rover Sport is the luxury SUV for arrivals that need a little more presence. Air suspension, a commanding view and a cabin that stays quiet at highway speed — equally at home outside a hotel or on a hill road.',
    selfDrive: true,
    chauffeur: true,
    chauffeurPricePerDay: 24499,
    luggage: '3 large bags',
    engine: '3.0L diesel',
    mileage: '11 km/l',
    fuelTank: '80 litres',
    idealFor: ['Weddings & events', 'Executive travel', 'Luxury family trips', 'Guest hosting'],
    features: [
      'Air suspension',
      'Terrain response',
      'Meridian sound system',
      'Panoramic roof',
      'Heated and ventilated seats',
      '360° camera',
    ],
    inclusions: ['Comprehensive insurance', '24/7 roadside assistance', 'Digital handover checklist', 'Doorstep delivery'],
    addOns: ['Chauffeur', 'Zero-excess cover', 'Child seat', 'Wedding décor'],
    gallery: [
      'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1400&q=85',
      'https://images.unsplash.com/photo-1511919884226-fd3cad34687c?auto=format&fit=crop&w=1100&q=80',
      'https://images.unsplash.com/photo-1503736334956-4c8f8e92946d?auto=format&fit=crop&w=1100&q=80',
    ],
  },
};

export function getFleetDetail(id: string): FleetDetail | undefined {
  return FLEET_DETAILS[id];
}
