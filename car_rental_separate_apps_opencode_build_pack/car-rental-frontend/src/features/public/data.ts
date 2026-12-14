export interface PublicVehicle {
  id: string;
  name: string;
  category: 'Sedan' | 'SUV' | 'Luxury' | 'Electric' | 'Tempo';
  image: string;
  seats: number;
  transmission: 'Automatic' | 'Manual';
  fuel: string;
  pricePerDay: number;
  badge?: string;
  highlights: string[];
}

export const VEHICLES: PublicVehicle[] = [
  {
    id: 'mercedes-s-class',
    name: 'Mercedes-Benz S-Class',
    category: 'Luxury',
    image: 'https://images.unsplash.com/photo-1618843479313-40f8afb4b4d8?auto=format&fit=crop&w=1200&q=80',
    seats: 5,
    transmission: 'Automatic',
    fuel: 'Petrol',
    pricePerDay: 24999,
    badge: 'Flagship',
    highlights: ['Chauffeur ready', 'Executive rear lounge', 'Burmester audio'],
  },
  {
    id: 'bmw-5-series',
    name: 'BMW 5 Series',
    category: 'Luxury',
    image: 'https://images.unsplash.com/photo-1555215695-3004980ad54e?auto=format&fit=crop&w=1200&q=80',
    seats: 5,
    transmission: 'Automatic',
    fuel: 'Petrol',
    pricePerDay: 18999,
    badge: 'Most booked',
    highlights: ['Adaptive cruise', 'Vegas leather', 'Airport priority'],
  },
  {
    id: 'audi-a6',
    name: 'Audi A6 L',
    category: 'Sedan',
    image: 'https://images.unsplash.com/photo-1606664515524-ed2f786a0bd6?auto=format&fit=crop&w=1200&q=80',
    seats: 5,
    transmission: 'Automatic',
    fuel: 'Petrol',
    pricePerDay: 14999,
    highlights: ['Long wheelbase', 'Quattro grip', 'Corporate billing'],
  },
  {
    id: 'toyota-fortuner',
    name: 'Toyota Fortuner',
    category: 'SUV',
    image: 'https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?auto=format&fit=crop&w=1200&q=80',
    seats: 7,
    transmission: 'Automatic',
    fuel: 'Diesel',
    pricePerDay: 7999,
    badge: 'Outstation favourite',
    highlights: ['4x4 capability', '7 seats', 'Hill assist'],
  },
  {
    id: 'hyundai-ioniq',
    name: 'Hyundai Ioniq 5',
    category: 'Electric',
    image: 'https://images.unsplash.com/photo-1580273916550-e323be2ae537?auto=format&fit=crop&w=1200&q=80',
    seats: 5,
    transmission: 'Automatic',
    fuel: 'Electric',
    pricePerDay: 6499,
    badge: 'Zero emission',
    highlights: ['450 km range', 'Ultra-fast charge', 'Solar roof'],
  },
  {
    id: 'honda-city',
    name: 'Honda City',
    category: 'Sedan',
    image: 'https://images.unsplash.com/photo-1502877338535-766e1452684a?auto=format&fit=crop&w=1200&q=80',
    seats: 5,
    transmission: 'Automatic',
    fuel: 'Petrol',
    pricePerDay: 3499,
    badge: 'Best value',
    highlights: ['Sunroof', 'Lane watch', 'Unlimited city km'],
  },
  {
    id: 'toyota-innova',
    name: 'Toyota Innova Crysta',
    category: 'Tempo',
    image: 'https://images.unsplash.com/photo-1494976388531-d1058494cdd8?auto=format&fit=crop&w=1200&q=80',
    seats: 7,
    transmission: 'Manual',
    fuel: 'Diesel',
    pricePerDay: 4999,
    highlights: ['Family travel', 'Large boot', 'Driver included'],
  },
  {
    id: 'range-rover-sport',
    name: 'Range Rover Sport',
    category: 'Luxury',
    image: 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1200&q=80',
    seats: 5,
    transmission: 'Automatic',
    fuel: 'Diesel',
    pricePerDay: 21999,
    badge: 'Signature',
    highlights: ['Air suspension', 'Terrain response', 'Wedding fleet'],
  },
];

export interface Service {
  id: string;
  title: string;
  tagline: string;
  description: string;
  icon: string;
  points: string[];
  accent: string;
}

export const SERVICES: Service[] = [
  {
    id: 'self-drive',
    title: 'Self-Drive Rentals',
    tagline: 'Your road. Your rules.',
    description:
      'Pick from a meticulously maintained fleet, unlock with a digital key and drive out in under ten minutes. Transparent day rates, unlimited city kilometres and 24/7 roadside cover.',
    icon: 'key',
    points: ['Instant digital check-in', 'Unlimited city km', 'Doorstep delivery', 'Zero hidden charges'],
    accent: '#2dd4bf',
  },
  {
    id: 'chauffeur',
    title: 'Chauffeur & Executive',
    tagline: 'Arrive rested, arrive early.',
    description:
      'Background-verified chauffeurs who know the city, the shortcuts and the etiquette. Perfect for board meetings, airport runs and everything that cannot afford a delay.',
    icon: 'steering',
    points: ['Verified professional drivers', 'Flight tracking', 'Meet & greet', 'Corporate billing'],
    accent: '#facc15',
  },
  {
    id: 'corporate',
    title: 'Corporate Mobility',
    tagline: 'One partner for every journey.',
    description:
      'A single dashboard for employee commutes, guest travel and executive cars. Consolidated invoices, cost-centre tagging and dedicated account management.',
    icon: 'briefcase',
    points: ['Monthly consolidated billing', 'Cost-centre reports', 'Dedicated manager', 'SLA-backed support'],
    accent: '#60a5fa',
  },
  {
    id: 'subscription',
    title: 'Car Subscriptions',
    tagline: 'A new car, every month.',
    description:
      'Monthly all-inclusive plans with insurance, servicing and maintenance covered. Swap models as your needs change — no down payment, no resale, no paperwork.',
    icon: 'refresh',
    points: ['Zero down payment', 'Insurance included', 'Free model swaps', 'Doorstep servicing'],
    accent: '#a78bfa',
  },
  {
    id: 'airport',
    title: 'Airport Transfers',
    tagline: 'Landed. Already moving.',
    description:
      'Fixed, all-inclusive airport pricing with live flight tracking. Your chauffeur adjusts to delays automatically, so a late landing never becomes a late arrival.',
    icon: 'plane',
    points: ['Flight delay tracking', '60 min free wait', 'Fixed all-in pricing', 'Luggage assistance'],
    accent: '#fb7185',
  },
  {
    id: 'events',
    title: 'Weddings & Events',
    tagline: 'Make the entrance unforgettable.',
    description:
      'Curated luxury fleets, ribbon-ready décor and uniformed chauffeurs for the biggest days. Convoy coordination handled end to end.',
    icon: 'spark',
    points: ['Curated luxury convoy', 'Décor on request', 'Convoy coordination', 'Guest shuttles'],
    accent: '#f472b6',
  },
];

export const TESTIMONIALS = [
  {
    quote:
      'One dashboard, one invoice, zero last-minute chaos. Leadership travel, guest pickups and employee commutes all run through a single consolidated account with a dedicated manager.',
    name: 'Corporate mobility',
    role: 'Consolidated billing & account management',
    initials: 'CM',
  },
  {
    quote:
      'Spotless cars, an eight-minute handover and support that answers at midnight — whether it is a nine-day family trip or a quick airport run.',
    name: 'Family & leisure',
    role: 'Doorstep handover & 24/7 support',
    initials: 'FL',
  },
  {
    quote:
      'Insurance, servicing and model swaps bundled into one monthly plan. Change to an EV for a week whenever the itinerary calls for it.',
    name: 'Car subscription',
    role: 'All-inclusive monthly mobility',
    initials: 'CS',
  },
];

export const FAQS = [
  {
    q: 'What documents do I need to rent a car?',
    a: 'A valid driving licence, Aadhaar or passport for identity, and a credit or debit card for the security deposit. International guests need a valid driving licence plus an International Driving Permit where applicable.',
  },
  {
    q: 'Is fuel included in the rental price?',
    a: 'Our day rates are fuel-exclusive unless stated otherwise. Vehicles are handed over with a specific fuel level and should be returned at the same level. Chauffeur bookings include fuel within the quoted city or outstation package.',
  },
  {
    q: 'How does the security deposit work?',
    a: 'A refundable deposit is authorised on your card at pickup. It is released within 3–5 working days of return, after the vehicle inspection and any toll or traffic challan reconciliation.',
  },
  {
    q: 'Can I take the car to another city or state?',
    a: 'Yes. Outstation travel is available and can be added at checkout. Inter-state permits are arranged by us. Let us know the route so we can plan permits and roadside cover.',
  },
  {
    q: 'What is included in a car subscription?',
    a: 'Insurance, routine servicing, maintenance, roadside assistance and vehicle registration costs. You pay a monthly fee and a refundable security deposit. Fuel, tolls and challans are billed to you.',
  },
  {
    q: 'What happens if I need to cancel?',
    a: 'Free cancellation up to 24 hours before pickup. Cancellations within 24 hours are charged one day’s rental. Subscription cancellations follow the plan’s notice period.',
  },
];

export const PLANS = [
  {
    name: 'City',
    price: 3499,
    period: 'per day onwards',
    description: 'Everyday self-drive for errands, meetings and weekend escapes.',
    features: ['Sedan or compact SUV', 'Unlimited city km', 'Basic insurance', '24/7 roadside cover', 'Digital key handover'],
    cta: 'Reserve a city car',
    featured: false,
  },
  {
    name: 'Executive',
    price: 14999,
    period: 'per day onwards',
    description: 'Chauffeur-driven luxury for leadership, guests and special days.',
    features: ['Luxury sedan or SUV', 'Verified chauffeur', 'Fuel included in city', 'Flight tracking', 'Corporate invoicing'],
    cta: 'Book executive travel',
    featured: true,
  },
  {
    name: 'Subscribe',
    price: 34999,
    period: 'per month onwards',
    description: 'A car on subscription with everything except fuel covered.',
    features: ['Zero down payment', 'Insurance & servicing', 'Free monthly swap', 'Doorstep service', 'Cancel with 30-day notice'],
    cta: 'Explore subscriptions',
    featured: false,
  },
];

export const PROCESS = [
  {
    step: '01',
    title: 'Tell us the journey',
    body: 'Share your dates, route and preferred car. A mobility advisor responds within 15 minutes with options and a fixed quote.',
  },
  {
    step: '02',
    title: 'Confirm in a click',
    body: 'Review the quote, verify your documents online and pay the refundable deposit. No showroom visit required.',
  },
  {
    step: '03',
    title: 'Doorstep handover',
    body: 'We deliver the car sanitised and inspected, walk you through a 60-second handover and hand over the keys.',
  },
  {
    step: '04',
    title: 'Drive, return, done',
    body: 'Support is a call away for the entire trip. Return at the agreed point and your deposit is released automatically.',
  },
];
