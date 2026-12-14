require('dotenv').config();
const mongoose = require('mongoose');

const companyId = process.argv[2] || process.env.SEED_COMPANY_ID || 'comp_demo_seed01';

const plans = [
  {
    name: 'City',
    slug: 'city',
    description: 'Everyday self-drive for errands, meetings and weekend escapes.',
    price: 3499,
    period: 'per day onwards',
    features: [
      'Sedan or compact SUV',
      'Unlimited city kilometres',
      'Comprehensive insurance',
      '24/7 roadside cover',
      'Digital key handover',
    ],
    ctaLabel: 'Reserve a city car',
    ctaHref: '/contact?service=Self-Drive%20Rentals',
    featured: false,
    active: true,
    order: 1,
    badge: 'Everyday',
  },
  {
    name: 'Executive',
    slug: 'executive',
    description: 'Chauffeur-driven luxury for leadership, guests and special days.',
    price: 14999,
    period: 'per day onwards',
    features: [
      'Luxury sedan or SUV',
      'Verified professional chauffeur',
      'Fuel included within the city',
      'Flight tracking and meet & greet',
      'Corporate invoicing',
    ],
    ctaLabel: 'Book executive travel',
    ctaHref: '/contact?service=Chauffeur%20%26%20Executive',
    featured: true,
    active: true,
    order: 2,
    badge: 'Most popular',
  },
  {
    name: 'Subscribe',
    slug: 'subscribe',
    description: 'A car on subscription with everything except fuel covered.',
    price: 34999,
    period: 'per month onwards',
    features: [
      'Zero down payment',
      'Insurance and servicing included',
      'One free model swap each month',
      'Doorstep service',
      'Cancel with 30-day notice',
    ],
    ctaLabel: 'Explore subscriptions',
    ctaHref: '/contact?service=Car%20Subscriptions',
    featured: false,
    active: true,
    order: 3,
    badge: 'All-inclusive',
  },
];

const caasPlans = [
  {
    name: 'Essential',
    slug: 'essential',
    description: 'A dependable city car on a monthly plan with insurance and servicing included.',
    monthlyPrice: 24999,
    termMonths: 12,
    kmPerMonth: 1000,
    deposit: 25000,
    features: ['Compact sedan or hatchback', 'Insurance & servicing', '24/7 roadside assistance', 'Doorstep delivery'],
    vehicleClass: 'Car',
    badge: 'City',
    featured: false,
    active: true,
    order: 1,
  },
  {
    name: 'Premium',
    slug: 'premium',
    description: 'A premium SUV or executive sedan with a monthly model-swap allowance.',
    monthlyPrice: 44999,
    termMonths: 12,
    kmPerMonth: 1500,
    deposit: 50000,
    features: ['Premium SUV or sedan', 'Insurance & servicing', 'One monthly model swap', 'Doorstep service'],
    vehicleClass: 'Car',
    badge: 'Most popular',
    featured: true,
    active: true,
    order: 2,
  },
  {
    name: 'Executive',
    slug: 'executive',
    description: 'A flagship car with chauffeur support, priority swaps and a dedicated account manager.',
    monthlyPrice: 89999,
    termMonths: 24,
    kmPerMonth: 2000,
    deposit: 100000,
    features: ['Flagship sedan or luxury SUV', 'Insurance & servicing', 'Priority model swaps', 'Dedicated manager'],
    vehicleClass: 'Car',
    badge: 'Flagship',
    featured: false,
    active: true,
    order: 3,
  },
];

const posts = [
  {
    title: 'How to choose the right car for a 1,000 km road trip',
    slug: 'choose-the-right-car-for-a-road-trip',
    excerpt:
      'Ground clearance, boot space, seating comfort and fuel stops matter more than badge value. A practical checklist for long-distance rentals.',
    category: 'Guides',
    tags: ['road trip', 'SUVs', 'planning'],
    author: 'WheelHouse Mobility',
    status: 'published',
    featured: true,
    readMinutes: 6,
    coverImage:
      'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1400&q=80',
    publishedAt: new Date('2026-10-28T09:00:00.000Z'),
    content: `## Start with the people, not the car

The best road-trip car is the one that fits the whole group comfortably, not the one with the biggest badge. Count the passengers, add luggage, and then choose a category with room to spare.

### Questions that decide the category

- **How many adults and children?** Three adults plus luggage usually need an SUV, not a sedan.
- **How much luggage?** A seven-seater with the third row up has very little boot space.
- **What is the road surface?** Hill routes and monsoon roads reward ground clearance.
- **How long are the driving days?** Comfort and cruise control matter more than horsepower.

## Sedan, SUV or tempo traveller?

A sedan is the most efficient choice for two to three people on smooth highways. An SUV is better for four to five people, rough roads and a heavier boot. A tempo traveller makes sense for larger families or groups who want to stay together.

## Check the boring things

Confirm the fuel type, the spare tyre, the FASTag balance and the inter-state permit before you leave. Every WheelHouse handover includes a digital checklist, so you can see exactly what has been inspected.

## Plan fuel and rest stops

Motorway fuel stations are easy. Interior routes can be sparse. Plan a break every two hours and keep a bottle of water and a basic first-aid kit in the cabin.

> A good road trip is not about the fastest car. It is about arriving with everyone still smiling.

Ready to plan yours? Send us the route and dates and we will recommend the right vehicle.`,
  },
  {
    title: 'Inside the WheelHouse platform: from booking to P&L',
    slug: 'inside-the-wheelhouse-platform',
    excerpt:
      'A quick tour of the operating system behind the fleet: live vehicle status, bookings, handovers, expenses and per-vehicle profitability.',
    category: 'Platform',
    tags: ['SaaS', 'fleet management', 'operations'],
    author: 'WheelHouse Product',
    status: 'published',
    featured: false,
    readMinutes: 5,
    coverImage:
      'https://images.unsplash.com/photo-1551288049-bebda4e38f71?auto=format&fit=crop&w=1400&q=80',
    publishedAt: new Date('2026-10-21T09:00:00.000Z'),
    content: `## One operating system for the whole fleet

Spreadsheets break when a fleet grows. The WheelHouse platform keeps the daily operating picture in one place, so your team can spend less time reconciling and more time serving customers.

### What the console covers

- **Fleet command centre** — status, location, odometer, fuel and documents for every vehicle.
- **Bookings and dispatch** — availability, handover checklists, driver assignment and trip history.
- **CRM** — leads, follow-ups, customers and conversion tracking.
- **Finance** — payments, invoices, expenses, deposits and per-vehicle P&L.
- **Subscriptions** — recurring plans, renewals and contract lifecycle.
- **Reports** — utilisation, revenue, margin and exportable operational reports.

## Why per-vehicle P&L matters

Revenue alone hides the truth. A car that earns well but spends too much on servicing and fuel may be your worst performer. Recording expenses against the vehicle turns gross revenue into a real margin number.

## Built for roles, not just admins

Owners see everything. Branch managers see their branch. Drivers see their duty list. Support teams see the service queue. Permissions are enforced on the server, not just hidden in the interface.

Want a walkthrough? Book a platform demo with our team.`,
  },
  {
    title: 'What a proper pre-handover inspection actually checks',
    slug: 'pre-handover-inspection-checklist',
    excerpt:
      'A 42-point inspection is only useful if it is consistent. Here is what we check before every car leaves the yard.',
    category: 'Fleet',
    tags: ['maintenance', 'safety', 'inspection'],
    author: 'WheelHouse Operations',
    status: 'published',
    featured: false,
    readMinutes: 4,
    coverImage:
      'https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?auto=format&fit=crop&w=1400&q=80',
    publishedAt: new Date('2026-10-14T09:00:00.000Z'),
    content: `## Inspection is a habit, not a form

Every car follows the same checklist before every handover. The point is not to create paperwork. The point is to catch small problems before they become roadside breakdowns.

### Exterior and safety

- Tyres: tread depth, pressure and visible damage
- Lights: headlamps, indicators, brake lights and hazards
- Windscreen: chips, cracks and wiper condition
- Body: new dents, scratches or loose trim
- Mirrors and cameras: clean and correctly adjusted

### Fluids and mechanicals

- Engine oil and coolant levels
- Brake fluid and washer fluid
- Battery health and terminals
- Spare tyre, jack and tool kit
- FASTag balance and fuel level

### Interior and customer experience

- Deep clean and sanitisation
- Air conditioning performance
- Infotainment and connectivity
- Seatbelts and child-seat anchor points
- Phone charger, umbrella and welcome card

## The digital handover

Photos, odometer readings and checklist results are attached to the booking. If something changes during the trip, there is a clear record of the condition at pickup.

A consistent inspection process protects the customer, the driver and the vehicle. It is the least glamorous part of rental — and one of the most important.`,
  },
];

async function seed() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
  const db = mongoose.connection.db;
  const now = new Date();

  for (const plan of plans) {
    await db.collection('pricingplans').updateOne(
      { companyId, slug: plan.slug },
      { $setOnInsert: { companyId, ...plan, createdAt: now, updatedAt: now } },
      { upsert: true },
    );
  }

  for (const plan of caasPlans) {
    await db.collection('caasplans').updateOne(
      { companyId, slug: plan.slug },
      { $setOnInsert: { companyId, ...plan, createdAt: now, updatedAt: now } },
      { upsert: true },
    );
  }

  for (const post of posts) {
    await db.collection('blogposts').updateOne(
      { companyId, slug: post.slug },
      { $setOnInsert: { companyId, ...post, createdAt: now, updatedAt: now } },
      { upsert: true },
    );
  }

  console.log(`Seeded ${plans.length} pricing plans, ${caasPlans.length} CaaS plans and ${posts.length} blog posts for ${companyId}.`);
  await mongoose.disconnect();
}

seed().catch((error) => {
  console.error('Failed to seed public content:', error);
  process.exit(1);
});
