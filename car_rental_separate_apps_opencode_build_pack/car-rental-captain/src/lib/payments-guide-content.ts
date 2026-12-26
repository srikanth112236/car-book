/**
 * In-app Pilot Payments Guide content (static, pure).
 *
 * Explains the 5 booking-split + payout topics shown in the captain app:
 *  1. 70% direct collection at drop-off (Cash / pilot UPI)
 *  2. 30% online company share covers commission + ₹3 platform fee, excess to wallet
 *  3. 100% online bookings: ₹0 cash to collect, net earnings to wallet
 *  4. 1 payout request per IST day + speed slabs (15-Minute Priority / T+1 / T+2)
 *  5. NSF handling at drop-off (Confirm Cash/UPI Paid, Retry Link, Log NSF Carry-Over)
 */

export interface PaymentsGuideTopic {
  id:
    | 'split_direct'
    | 'company_share'
    | 'online_100'
    | 'payout_slabs'
    | 'nsf_dropoff';
  badge: string;
  title: string;
  body: string;
  bullets: string[];
  tone: 'green' | 'blue' | 'amber' | 'neutral';
}

export const PAYMENTS_GUIDE_TITLE = 'Pilot Payments Guide';
export const PAYMENTS_GUIDE_SUBTITLE =
  'How 70/30 split bookings, 100% online bookings, payouts and NSF are settled on Kwiqdo.';

export const PAYMENTS_GUIDE_EXAMPLE = {
  fareSubtotalPaise: 10_000,
  platformFeePaise: 300,
  totalChargePaise: 10_300,
  commissionRatePct: 15,
  commissionPaise: 1_500,
  companyShareTargetPaise: 3_090,
  companyCollectPaise: 3_090,
  pilotDirectPaise: 7_210,
  pilotWalletCreditPaise: 1_290,
  pilotNetTotalPaise: 8_500,
} as const;

export const PILOT_PAYMENTS_GUIDE_TOPICS: readonly PaymentsGuideTopic[] = [
  {
    id: 'split_direct',
    badge: '70% DIRECT',
    title: '70% is collected directly by you at drop-off',
    body:
      'On 70/30 bookings the rider pays roughly 70% of the fare directly to you at drop-off — in Cash or to your own UPI. That share is yours immediately and is not routed through your Kwiqdo payout balance.',
    bullets: [
      'Green banner at drop-off highlights the exact direct amount to collect.',
      'Collect Cash / pilot UPI only for that direct share — never the company portion.',
      'The direct share is shown as “Collect ₹X directly” on the payment screen.',
    ],
    tone: 'green',
  },
  {
    id: 'company_share',
    badge: '30% ONLINE',
    title: '30% online covers commission + ₹3 platform fee, excess to wallet',
    body:
      'Kwiqdo collects the remaining ~30% online from the rider. Ride commission, the ₹3 platform fee (₹0 with an active Pass) and any GST/tax are deducted from that company share, and any excess above those is credited to your Kwiqdo Wallet once the online share is confirmed.',
    bullets: [
      'Company share = higher of ~30% of total fare or (commission + platform fee).',
      'Commission is charged only on the fare subtotal (never on the platform fee or tax).',
      'Wallet credit = company share − commission − platform fee − tax.',
      'Worked example: ₹100 fare + ₹3 fee = ₹103. 30% online = ₹30.90; commission 15% = ₹15; platform fee ₹3; ₹12.90 goes to your wallet. You collect ₹72.10 direct → ₹85 net (₹100 − ₹15).',
    ],
    tone: 'green',
  },
  {
    id: 'online_100',
    badge: '100% ONLINE',
    title: '100% online bookings: ₹0 cash to collect',
    body:
      'When the booking is 100% online, the rider pays the entire fare through the app. Show the blue “₹0 CASH TO COLLECT” banner, collect nothing at drop-off, and your net earnings (total charge − commission − platform fee − tax) are credited to your Kwiqdo Wallet once the payment is confirmed.',
    bullets: [
      'Blue banner at drop-off states ₹0 cash to collect and the wallet net earnings.',
      'No cash dues are created for these rides.',
      'Wallet credit = total customer charge − commission − platform fee − tax (net fare earnings).',
    ],
    tone: 'blue',
  },
  {
    id: 'payout_slabs',
    badge: 'PAYOUTS',
    title: '1 payout request per day · 15-Minute Priority · T+1 · T+2',
    body:
      'Withdraw your settled Kwiqdo Wallet balance with one payout request per IST calendar day. Your daily quota resets at 12:00 AM IST. Choose the speed slab that suits you — bank/UPI verification is required before any payout is released.',
    bullets: [
      'Today’s Request Quota shows 0/1 or 1/1; a second request is rejected with nextAllowedAt (12:00 AM IST).',
      '15-Minute Priority: released within ~15 minutes; flat configured fee (default ₹5 per payout).',
      'Next-Day (T+1 — ₹0 Fee): released the next day at 12:00 AM IST; ₹0 fee.',
      'Standard (T+2 — ₹0 Fee): released after 2 days at 12:00 AM IST; ₹0 fee.',
      'Failed payouts do not consume your daily quota — fix the issue and retry with a new request.',
    ],
    tone: 'neutral',
  },
  {
    id: 'nsf_dropoff',
    badge: 'NSF AT DROP-OFF',
    title: 'If the rider’s online payment fails (insufficient funds)',
    body:
      'An NSF (insufficient funds) failure never changes the locked fare. The captain payment screen turns amber and shows the pending online amount with three actions so you can finish the handover cleanly.',
    bullets: [
      'Confirm Cash/UPI Paid — rider pays you the pending online amount in Cash/UPI; confirmation completes the ride and clears the pending payment.',
      'Retry Link — retry the online payment / QR so the rider can pay digitally.',
      'Log NSF Carry-Over — record that the rider will settle later; the ride stays payment-pending and nothing is captured.',
    ],
    tone: 'amber',
  },
];
