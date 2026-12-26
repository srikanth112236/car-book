export type SmartTopic =
  | 'customer.habit_route'
  | 'customer.proximity_place'
  | 'customer.playful_checkin'
  | 'customer.daily_digest'
  | 'customer.incomplete_booking'
  | 'customer.weather_surge'
  | 'pilot.high_priority_nearby'
  | 'pilot.zone_busy'
  | 'pilot.bonus_progress'
  | 'pilot.playful_readiness'
  | 'pilot.daily_digest'
  | 'pilot.parcel_peak';

export interface SmartCopyTemplate {
  id: string;
  title: string;
  body: string;
}

export const SMART_COPY_POOL: Record<SmartTopic, SmartCopyTemplate[]> = {
  'customer.habit_route': [
    {
      id: 'ch_1',
      title: 'Heading to {destination}?',
      body: 'A ride is {eta} min away. Tap to roll out right on time.',
    },
    {
      id: 'ch_2',
      title: 'Your usual {destination} run',
      body: 'Ready to skip the rush? Nearby pilots are online now.',
    },
    {
      id: 'ch_3',
      title: 'Right on schedule!',
      body: 'Book your trip to {destination} in one tap.',
    },
  ],
  'customer.proximity_place': [
    {
      id: 'cp_1',
      title: 'Back near {place}?',
      body: 'Need a quick ride? Pilots are circling nearby.',
    },
    {
      id: 'cp_2',
      title: 'Ready to head out?',
      body: 'Quick pickup available near {place} right now.',
    },
  ],
  'customer.playful_checkin': [
    {
      id: 'ck_1',
      title: 'Are you ready to go today?',
      body: 'Roads look friendly — tap if you have places to be.',
    },
    {
      id: 'ck_2',
      title: 'Let us handle the driving',
      body: 'Sit back, skip parking, and ride with Kwiqdo today.',
    },
    {
      id: 'ck_3',
      title: 'Quick check-in from Kwiqdo',
      body: 'Coffee run, office, or airport? We are ready when you are.',
    },
    {
      id: 'ck_4',
      title: 'No surge blues right now',
      body: 'Smooth fares across your area if you are heading out.',
    },
  ],
  'customer.daily_digest': [
    {
      id: 'cd_1',
      title: 'Your Kwiqdo day in numbers',
      body: '{rides} rides · ₹{spent} spent · ₹{saved} saved today.',
    },
    {
      id: 'cd_2',
      title: 'Today’s ride summary',
      body: 'You took {rides} trips and saved ₹{saved} with Kwiqdo.',
    },
  ],
  'customer.incomplete_booking': [
    {
      id: 'ci_1',
      title: 'Still going to {destination}?',
      body: 'Fare is steady right now. Lock your ride in one tap.',
    },
    {
      id: 'ci_2',
      title: 'Your {destination} ride is waiting',
      body: 'Pilots are nearby with fast pickup.',
    },
  ],
  'customer.weather_surge': [
    {
      id: 'cw_1',
      title: 'Rain picking up near {zone}',
      body: 'Book 5 minutes early to beat the wait.',
    },
    {
      id: 'cw_2',
      title: 'Demand rising in {zone}',
      body: 'Grab your ride early before surge kicks in.',
    },
  ],
  'pilot.high_priority_nearby': [
    {
      id: 'ph_1',
      title: 'High-Fare Ride · ₹{fare}',
      body: '{pickup} ({distance} km away) — tap Accept fast!',
    },
    {
      id: 'ph_2',
      title: 'Priority Offer · ₹{fare}',
      body: 'Top-paying pickup just {distance} km from you.',
    },
  ],
  'pilot.zone_busy': [
    {
      id: 'pz_1',
      title: '{zone} is buzzing (+{surge}x)',
      body: 'Go online now for fast back-to-back trips.',
    },
    {
      id: 'pz_2',
      title: 'High demand near {zone}',
      body: 'Short wait times and surge fares active right now.',
    },
  ],
  'pilot.bonus_progress': [
    {
      id: 'pb_1',
      title: '{done}/{target} trips done!',
      body: 'Just {remaining} more ride(s) to unlock ₹{bonus} extra.',
    },
    {
      id: 'pb_2',
      title: 'So close to ₹{bonus} bonus!',
      body: 'Complete {remaining} more trip(s) today to cash it in.',
    },
  ],
  'pilot.playful_readiness': [
    {
      id: 'pr_1',
      title: 'Ready to roll today?',
      body: 'Peak hours are live — go online and grab top fares.',
    },
    {
      id: 'pr_2',
      title: 'Rides are calling!',
      body: 'Nearby riders are searching right now. Jump online?',
    },
    {
      id: 'pr_3',
      title: 'Good time to hit the road',
      body: 'Steady demand in your zone — earn on your schedule.',
    },
  ],
  'pilot.daily_digest': [
    {
      id: 'pd_1',
      title: 'Today’s shift summary',
      body: '{trips} trips · ₹{earnings} earned · ₹{bonus} bonus.',
    },
    {
      id: 'pd_2',
      title: 'Great run today!',
      body: 'Finished {trips} trips for ₹{earnings} total. Rest well!',
    },
  ],
  'pilot.parcel_peak': [
    {
      id: 'pp_1',
      title: 'Afternoon parcel rush is on',
      body: 'Quick short drops nearby to boost your hourly pay.',
    },
    {
      id: 'pp_2',
      title: 'Easy parcel trips waiting',
      body: 'Pick up short-distance deliveries in your zone now.',
    },
  ],
};

function interpolate(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (_, key: string) =>
    vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : `{${key}}`,
  );
}

export function pickSmartCopy(
  topic: SmartTopic,
  recentCopyIds: string[] = [],
  vars?: Record<string, string | number>,
): SmartCopyTemplate {
  const pool = SMART_COPY_POOL[topic];
  const recentSet = new Set(recentCopyIds);
  const fresh = pool.filter((item) => !recentSet.has(item.id));
  const chosen = fresh.length > 0 ? fresh[0] : pool[0];
  return {
    id: chosen.id,
    title: interpolate(chosen.title, vars),
    body: interpolate(chosen.body, vars),
  };
}
