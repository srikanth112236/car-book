export type NotifCategory =
  | 'all'
  | 'ride'
  | 'savings'
  | 'parcel'
  | 'payments'
  | 'safety'
  | 'chat'
  | 'schedule'
  | 'system';

export type NotifVisual =
  | 'obsidian'
  | 'emerald'
  | 'crimson'
  | 'amber'
  | 'goldTicket'
  | 'whiteStripe'
  | 'midnight'
  | 'pastel'
  | 'island'
  | 'split';

export type NotifCatalogItem = {
  id: string;
  num: string;
  category: Exclude<NotifCategory, 'all'>;
  visual: NotifVisual;
  eyebrow: string;
  title: string;
  compactBody: string;
  expandedBody: string;
  badge?: string;
  ctaPrimary: string;
  ctaSecondary?: string;
  pushTitle: string;
  pushBody: string;
  has3d?: 'bike' | 'auto' | 'cab' | 'parcel' | 'gift' | 'pass' | 'referral' | 'location';
};

export const NOTIF_CATEGORIES: { id: NotifCategory; label: string }[] = [
  { id: 'all', label: 'All (84)' },
  { id: 'ride', label: 'Ride' },
  { id: 'savings', label: 'Savings' },
  { id: 'parcel', label: 'Parcel' },
  { id: 'payments', label: 'Payments' },
  { id: 'safety', label: 'Safety' },
  { id: 'chat', label: 'Chat' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'system', label: 'System' },
];

type Seed = Omit<NotifCatalogItem, 'id' | 'num' | 'pushTitle' | 'pushBody' | 'ctaPrimary'> & {
  ctaPrimary?: string;
  pushTitle?: string;
  pushBody?: string;
};

const SEEDS: Seed[] = [
  // ---- RIDE (12) ----
  { category: 'ride', visual: 'obsidian', eyebrow: 'BOOKED', title: 'Ride confirmed', compactBody: 'Searching nearby captains…', expandedBody: 'Your fare is locked while we match the closest verified captain within 1.5 km.', badge: 'LOCKED', ctaPrimary: 'Track', ctaSecondary: 'Cancel', has3d: 'bike' },
  { category: 'ride', visual: 'island', eyebrow: 'MATCHING', title: '3 captains nearby', compactBody: 'Avg pickup 2 mins', expandedBody: 'Dispatch wave #1 notified 3 bikes and 2 autos in your area for fastest acceptance.', badge: '2m' },
  { category: 'ride', visual: 'whiteStripe', eyebrow: 'ASSIGNED', title: 'Ravi Kumar accepted', compactBody: 'Honda Activa · ★ 4.9', expandedBody: 'Captain Ravi (TS 09 AB 4421) is heading to your pickup gate. Tap to call or chat.', badge: '★ 4.9', ctaPrimary: 'Call', ctaSecondary: 'Chat', has3d: 'bike' },
  { category: 'ride', visual: 'obsidian', eyebrow: 'ARRIVING', title: 'Captain 2 mins away', compactBody: 'Keep pickup PIN ready', expandedBody: 'Turn on sound so you do not miss arrival. Share PIN 4829 only after boarding.', badge: '2m', ctaPrimary: 'View Map', has3d: 'auto' },
  { category: 'ride', visual: 'emerald', eyebrow: 'ARRIVED', title: 'Captain at Pickup Gate', compactBody: 'Share PIN 4829 to start', expandedBody: 'TS 09 AB 4421 is waiting outside. Free wait timer runs for the next 3 minutes.', badge: '4829', ctaPrimary: 'Share PIN', ctaSecondary: 'Call' },
  { category: 'ride', visual: 'island', eyebrow: 'ON TRIP', title: 'Trip started smoothly', compactBody: '14 mins to Hitec City', expandedBody: 'Live GPS safety tracking is active. Share trip link with trusted contacts anytime.', badge: '14m', ctaPrimary: 'Share Trip' },
  { category: 'ride', visual: 'amber', eyebrow: 'DELAY', title: 'Heavy traffic ahead', compactBody: 'ETA updated (+3 min)', expandedBody: 'Alternate flyover route checked. Your locked fare stays protected from traffic delay.', badge: '+3m', ctaPrimary: 'Details' },
  { category: 'ride', visual: 'amber', eyebrow: 'ROUTE', title: 'Minor route detour', compactBody: 'Checking captain path', expandedBody: 'Roadblock reported on main road. Captain took an alternate route toward your drop.', badge: 'DETOUR', ctaPrimary: 'View Map', ctaSecondary: 'SOS' },
  { category: 'ride', visual: 'pastel', eyebrow: 'ALMOST THERE', title: '2 mins to destination', compactBody: 'Ready to pay online', expandedBody: 'Check your seat and belongings before stepping out. Receipt generates automatically.', badge: '2m', ctaPrimary: 'Pay Now' },
  { category: 'ride', visual: 'whiteStripe', eyebrow: 'COMPLETED', title: 'You arrived safely', compactBody: 'Rate your captain ★', expandedBody: 'Trip complete! Total fare ₹84 including ₹12 instant discount. GST receipt ready.', badge: '₹84', ctaPrimary: 'Rate Ride', ctaSecondary: 'Receipt' },
  { category: 'ride', visual: 'midnight', eyebrow: 'REASSIGNED', title: 'New captain assigned', compactBody: 'Same locked fare · 3m', expandedBody: 'Previous captain cancelled. We auto-matched Suresh (TS 09 CD 9920) with no extra charge.', badge: '3m', ctaPrimary: 'View', has3d: 'cab' },
  { category: 'ride', visual: 'whiteStripe', eyebrow: 'CANCELLED', title: 'Free cancellation done', compactBody: '₹0 fee charged', expandedBody: 'Cancelled within the grace window. Reserved discount returned to your monthly cap.', badge: '₹0', ctaPrimary: 'Rebook' },

  // ---- SAVINGS (12) ----
  { category: 'savings', visual: 'goldTicket', eyebrow: 'SAVED', title: 'Instant discount −₹24', compactBody: 'Applied before GST', expandedBody: 'Platform-funded discount locked on your current booking. Zero impact on captain payout.', badge: '−₹24', ctaPrimary: 'Ledger', has3d: 'gift' },
  { category: 'savings', visual: 'emerald', eyebrow: 'PASS 10%', title: 'Pass saved ₹48 today', compactBody: '₹0 platform fee waived', expandedBody: 'Kwiqdo Pass waived ₹14 platform fee and applied 10% instant fare discount.', badge: '−₹48', ctaPrimary: 'Pass', has3d: 'pass' },
  { category: 'savings', visual: 'pastel', eyebrow: 'CAP 50%', title: 'Halfway to monthly cap', compactBody: '₹199 left this IST month', expandedBody: 'You unlocked ₹200 in instant savings so far. Keep riding to maximize your monthly cap.', badge: '50%', ctaPrimary: 'View' },
  { category: 'savings', visual: 'amber', eyebrow: 'CAP 90%', title: '₹39 left in discount cap', compactBody: 'Resets on 1st of month', expandedBody: 'Unused monthly cap expires at month end IST. Book one more ride to claim remaining savings.', badge: '₹39', ctaPrimary: 'Book Ride' },
  { category: 'savings', visual: 'goldTicket', eyebrow: 'STREAK', title: '5-ride streak unlocked!', compactBody: 'Silver perk badge earned', expandedBody: 'Consistent riding earned priority support and milestone badge on your Savings profile.', badge: '5x', ctaPrimary: 'Badges', has3d: 'referral' },
  { category: 'savings', visual: 'pastel', eyebrow: 'REFERRAL', title: 'Friend joined Kwiqdo', compactBody: 'Bonus unlocks on 1st ride', expandedBody: 'Your invite code was applied successfully. Both earn rewards after their first paid trip.', badge: 'PENDING', ctaPrimary: 'Track' },
  { category: 'savings', visual: 'emerald', eyebrow: 'REWARD', title: 'Referral bonus credited!', compactBody: 'Added to ride discounts', expandedBody: 'Your invited friend finished their first trip. Bonus draws automatically on upcoming rides.', badge: '+₹50', ctaPrimary: 'View', has3d: 'gift' },
  { category: 'savings', visual: 'obsidian', eyebrow: 'TRIAL ₹1', title: '7-day Pass Trial live', compactBody: 'Full Pass benefits active', expandedBody: 'Enjoy ₹0 platform fees and 10% instant discount for 7 days. Auto-expires if autopay is off.', badge: 'ACTIVE', ctaPrimary: 'Manage', has3d: 'pass' },
  { category: 'savings', visual: 'midnight', eyebrow: 'RENEWAL', title: 'Pass renewed · ₹99', compactBody: '40 fee-free rides reset', expandedBody: 'Monthly Kwiqdo Pass renewed successfully. Download GST receipt from Pass → Receipts.', badge: '₹99', ctaPrimary: 'Receipt' },
  { category: 'savings', visual: 'goldTicket', eyebrow: 'BONUS', title: 'Next ride gets 5% off', compactBody: 'Ride #3 qualifies today', expandedBody: 'Odd-number rides earn 5% off (up to ₹30/ride) even without Pass. Upgrade for every ride.', badge: '5% OFF', ctaPrimary: 'Book' },
  { category: 'savings', visual: 'amber', eyebrow: 'EXPIRING', title: 'Pass ends in 2 days', compactBody: 'Renew to keep 10% off', expandedBody: 'Enable UPI autopay for uninterrupted ₹0 platform fees and instant discounts.', badge: '2d', ctaPrimary: 'Renew' },
  { category: 'savings', visual: 'whiteStripe', eyebrow: 'LEGACY', title: 'Legacy cashback summary', compactBody: 'Read-only historical view', expandedBody: 'Legacy v2 cashback wallets are archived. New trips use instant upfront fare discounts.', badge: 'INFO', ctaPrimary: 'Open' },

  // ---- PARCEL (10) ----
  { category: 'parcel', visual: 'whiteStripe', eyebrow: 'PARCEL', title: 'Parcel pickup booked', compactBody: 'Order #WH-882 confirmed', expandedBody: 'Keep the item packed and sealed before captain arrives. Weight limit verified.', badge: '#882', ctaPrimary: 'Track', has3d: 'parcel' },
  { category: 'parcel', visual: 'obsidian', eyebrow: 'COURIER', title: 'Courier arriving in 4m', compactBody: 'Kiran · Bike Express', expandedBody: 'Share pickup details with gate security if needed. Live route opens automatically.', badge: '4m', ctaPrimary: 'Call', has3d: 'parcel' },
  { category: 'parcel', visual: 'emerald', eyebrow: 'PICKED UP', title: 'Parcel collected safely', compactBody: 'In transit to drop', expandedBody: 'Pickup photo proof recorded. Estimated drop time is 22 minutes.', badge: 'LIVE', ctaPrimary: 'Track' },
  { category: 'parcel', visual: 'island', eyebrow: 'TRANSIT', title: 'Parcel 1.2 km away', compactBody: 'Arriving in ~6 mins', expandedBody: 'Keep the recipient phone reachable to share the 4-digit delivery OTP.', badge: '6m' },
  { category: 'parcel', visual: 'obsidian', eyebrow: 'OTP READY', title: 'Delivery OTP: 7219', compactBody: 'Share only at handoff', expandedBody: 'Courier reached drop location. Confirm item condition before providing OTP 7219.', badge: '7219', ctaPrimary: 'Share OTP', has3d: 'parcel' },
  { category: 'parcel', visual: 'pastel', eyebrow: 'DELIVERED', title: 'Parcel handed over!', compactBody: 'Signed & proof captured', expandedBody: 'Order #WH-882 delivered successfully. View recipient confirmation photo in Parcel tab.', badge: 'DONE', ctaPrimary: 'Proof' },
  { category: 'parcel', visual: 'amber', eyebrow: 'WAIT TIME', title: 'Recipient unreachable', compactBody: 'Call recipient now', expandedBody: 'Courier tried calling twice at drop gate. Free waiting timer ends in 5 minutes.', badge: 'ACTION', ctaPrimary: 'Call', ctaSecondary: 'Chat' },
  { category: 'parcel', visual: 'crimson', eyebrow: 'RETURN', title: 'Return trip initiated', compactBody: 'Coming back to pickup', expandedBody: 'Recipient declined or unreachable. Parcel is being returned safely to sender.', badge: 'RETURN', ctaPrimary: 'Track' },
  { category: 'parcel', visual: 'midnight', eyebrow: 'SIZE CHECK', title: 'Vehicle upgraded to Auto', compactBody: 'Package exceeds bike bag', expandedBody: 'Approve the updated fare quote to continue dispatch with an Auto courier.', badge: 'QUOTE', ctaPrimary: 'Approve' },
  { category: 'parcel', visual: 'split', eyebrow: 'QR SCAN', title: 'Label ready to scan', compactBody: 'Show code to courier', expandedBody: 'Quick-scan QR accelerates pickup handoff and links proof directly to your booking.', badge: 'QR', ctaPrimary: 'Open QR' },

  // ---- PAYMENTS (10) ----
  { category: 'payments', visual: 'whiteStripe', eyebrow: 'PAID', title: '₹148 paid via UPI', compactBody: 'Payment verified instantly', expandedBody: 'Reference #UPI992841 confirmed. GST invoice ready in My Rides.', badge: 'PAID', ctaPrimary: 'Receipt' },
  { category: 'payments', visual: 'amber', eyebrow: 'CASH DUE', title: 'Pay ₹92 cash to captain', compactBody: 'Exact change appreciated', expandedBody: 'Discount already deducted before total. Ask captain to mark payment received.', badge: '₹92', ctaPrimary: 'Switch UPI' },
  { category: 'payments', visual: 'split', eyebrow: 'GST READY', title: 'Tax invoice generated', compactBody: 'CGST + SGST included', expandedBody: 'Download or share itemized PDF-style breakdown for business expense claims.', badge: 'GST', ctaPrimary: 'View' },
  { category: 'payments', visual: 'midnight', eyebrow: 'REFUND', title: 'Refund initiated · ₹45', compactBody: 'Takes 3-5 business days', expandedBody: 'Approved duplicate fee reversal sent back to original UPI handle.', badge: '₹45', ctaPrimary: 'Track' },
  { category: 'payments', visual: 'pastel', eyebrow: 'CREDITED', title: 'Refund credited to bank', compactBody: '₹45 settled via UPI', expandedBody: 'Bank confirmed successful reversal. Check your UPI app statement for details.', badge: 'DONE', ctaPrimary: 'Done' },
  { category: 'payments', visual: 'obsidian', eyebrow: 'AUTOPAY', title: 'Upcoming Pass renewal', compactBody: '₹99 scheduled in 2 days', expandedBody: 'UPI autopay mandate will debit automatically. Pause anytime in Pass → Autopay.', badge: '₹99', ctaPrimary: 'Manage' },
  { category: 'payments', visual: 'crimson', eyebrow: 'FAILED', title: 'Autopay debit failed', compactBody: 'Retry 1 of 3 tomorrow', expandedBody: 'Insufficient balance or bank limit. Pass benefits continue during grace period.', badge: 'RETRY', ctaPrimary: 'Pay Now' },
  { category: 'payments', visual: 'crimson', eyebrow: 'DECLINED', title: 'Online payment declined', compactBody: 'Retry UPI or pay Cash', expandedBody: 'No amount deducted. If debited, banks auto-reverse within 24–48 hours.', badge: 'RETRY', ctaPrimary: 'Retry', ctaSecondary: 'Cash' },
  { category: 'payments', visual: 'emerald', eyebrow: 'LOCKED', title: 'Fare locked for 5 mins', compactBody: 'Protected from surge', expandedBody: 'Quote ₹84 will not increase even if demand rises before you press Confirm.', badge: '5m', ctaPrimary: 'Book Now' },
  { category: 'payments', visual: 'midnight', eyebrow: 'SPLIT', title: 'Split fare share ready', compactBody: '₹42 requested by Rahul', expandedBody: 'Complete your equal trip share via UPI to close the group settlement.', badge: '₹42', ctaPrimary: 'Pay Share' },

  // ---- SAFETY (10) ----
  { category: 'safety', visual: 'crimson', eyebrow: 'SOS LIVE', title: 'Emergency SOS triggered', compactBody: 'Safety desk alerted now', expandedBody: 'Your live GPS coordinates and trip ID are streamed to our 24×7 safety desk.', badge: '112', ctaPrimary: 'Call 112', ctaSecondary: 'Safe Now' },
  { category: 'safety', visual: 'emerald', eyebrow: 'SHARING', title: 'Live trip shared', compactBody: '1 trusted contact viewing', expandedBody: 'Link expires automatically when your ride reaches the drop location.', badge: 'LIVE', ctaPrimary: 'Stop' },
  { category: 'safety', visual: 'pastel', eyebrow: 'CONTACT', title: 'Trusted contact saved', compactBody: 'Ready for 1-tap SOS', expandedBody: 'Added to Safety & SOS list stored locally for quick dialing anytime.', badge: 'SAVED', ctaPrimary: 'View' },
  { category: 'safety', visual: 'amber', eyebrow: 'SPEED', title: 'High speed noticed', compactBody: 'Are you comfortable?', expandedBody: 'Tap below to notify safety desk or request captain slow down politely.', badge: 'CHECK', ctaPrimary: "I'm OK", ctaSecondary: 'SOS' },
  { category: 'safety', visual: 'obsidian', eyebrow: 'CHECK-IN', title: 'Unusual stop detected', compactBody: 'Everything alright?', expandedBody: 'Vehicle paused for 4 mins away from traffic signal. Reply to keep desk updated.', badge: 'CHECK', ctaPrimary: "I'm OK", ctaSecondary: 'Help' },
  { category: 'safety', visual: 'midnight', eyebrow: 'NIGHT RIDE', title: 'Late-night safety active', compactBody: 'Extra GPS monitoring ON', expandedBody: 'Priority desk watch enabled for trips between 22:00 and 06:00 IST.', badge: 'ON', ctaPrimary: 'Share' },
  { category: 'safety', visual: 'crimson', eyebrow: 'ESCALATED', title: 'Ticket escalated to L2', compactBody: 'Safety lead assigned', expandedBody: 'Priority response SLA active. Expect a direct callback within 15 minutes.', badge: 'L2', ctaPrimary: 'Open' },
  { category: 'safety', visual: 'whiteStripe', eyebrow: 'HELMET', title: 'Helmet reminder', compactBody: 'Ask captain before ride', expandedBody: 'Always fasten the pillion helmet before your bike trip begins.', badge: 'TIP', ctaPrimary: 'Got it' },
  { category: 'safety', visual: 'emerald', eyebrow: 'VERIFIED', title: 'Plate & captain verified', compactBody: 'KYC & DL active', expandedBody: 'Always confirm plate matches TS 09 AB 4421 before stepping inside.', badge: 'KYC', ctaPrimary: 'OK' },
  { category: 'safety', visual: 'crimson', eyebrow: 'EMERGENCY', title: 'Dial 112 instantly', compactBody: 'Police & medical help', expandedBody: 'Direct national emergency shortcut available from active ride & Safety tab.', badge: '112', ctaPrimary: 'Dial 112' },

  // ---- CHAT (10) ----
  { category: 'chat', visual: 'obsidian', eyebrow: 'CAPTAIN', title: 'Ravi sent a message', compactBody: '“I’m near the blue gate”', expandedBody: 'Tap Reply to send a quick preset like “Coming down” or open full chat.', badge: 'NEW', ctaPrimary: 'Reply', ctaSecondary: 'Call' },
  { category: 'chat', visual: 'emerald', eyebrow: 'SUPPORT', title: 'Support replied to ticket', compactBody: 'Ticket #T-4920 updated', expandedBody: 'Our agent reviewed your fare receipt and posted an update in the thread.', badge: 'REPLY', ctaPrimary: 'Open' },
  { category: 'chat', visual: 'amber', eyebrow: 'MISSED CALL', title: 'Missed call from captain', compactBody: 'Call back for pickup', expandedBody: 'Masked calling keeps your personal mobile number completely private.', badge: 'CALL', ctaPrimary: 'Call Back' },
  { category: 'chat', visual: 'midnight', eyebrow: 'VOICE', title: 'Captain sent voice note', compactBody: '0:08 pickup direction', expandedBody: 'Listen quickly inside the active ride chat screen.', badge: '0:08', ctaPrimary: 'Play' },
  { category: 'chat', visual: 'whiteStripe', eyebrow: 'PHOTO', title: 'Landmark photo attached', compactBody: 'Captain shared gate spot', expandedBody: 'Tap to inspect exact waiting spot photo sent by your captain.', badge: 'IMG', ctaPrimary: 'View' },
  { category: 'chat', visual: 'pastel', eyebrow: 'TICKET', title: 'Support ticket created', compactBody: 'SLA target: 2 hours', expandedBody: 'Ticket #T-5012 logged. Track replies and activity timeline inside Help & Support.', badge: 'OPEN', ctaPrimary: 'Track' },
  { category: 'chat', visual: 'amber', eyebrow: 'SLA DUE', title: 'Awaiting your reply', compactBody: 'SLA timer paused', expandedBody: 'Reply with requested screenshot to resume priority SLA resolution.', badge: 'PAUSED', ctaPrimary: 'Reply' },
  { category: 'chat', visual: 'emerald', eyebrow: 'RESOLVED', title: 'Support ticket resolved', compactBody: 'Issue closed happily', expandedBody: 'Fee waived successfully. Reopen or create a new ticket if needed.', badge: 'DONE', ctaPrimary: 'View' },
  { category: 'chat', visual: 'island', eyebrow: 'GATE NOTE', title: 'Saved pickup note sent', compactBody: '“Ring Tower B intercom”', expandedBody: 'Captain received your doorstep instructions automatically on assignment.', badge: 'SENT' },
  { category: 'chat', visual: 'split', eyebrow: 'LANDMARK', title: 'Landmark shared with ride', compactBody: 'Opposite Metro Gate 2', expandedBody: 'Helps captain navigate directly to your exact curb without calling.', badge: 'PIN', ctaPrimary: 'Edit' },

  // ---- SCHEDULE (10) ----
  { category: 'schedule', visual: 'midnight', eyebrow: 'SCHEDULED', title: 'Airport ride confirmed', compactBody: 'Tomorrow · 06:30 AM', expandedBody: 'Cab Prime pre-booked. We assign your captain 30 mins before pickup.', badge: '06:30', ctaPrimary: 'Manage' },
  { category: 'schedule', visual: 'obsidian', eyebrow: '1H LEFT', title: 'Pickup in 1 hour', compactBody: 'Home → Airport T1', expandedBody: 'Traffic looks light (38 min drive). Captain assignment starts shortly.', badge: '1h', ctaPrimary: 'Details' },
  { category: 'schedule', visual: 'amber', eyebrow: '15M LEFT', title: 'Get ready · 15 min left', compactBody: 'Captain en route soon', expandedBody: 'Confirm bags and pickup gate note before the car arrives.', badge: '15m', ctaPrimary: 'View' },
  { category: 'schedule', visual: 'emerald', eyebrow: 'PRE-ASSIGNED', title: 'Cab captain assigned early', compactBody: 'Suresh · Swift Dzire', expandedBody: 'Guaranteed early morning arrival for TS 09 XY 1122.', badge: 'EARLY', ctaPrimary: 'Call' },
  { category: 'schedule', visual: 'split', eyebrow: 'MULTI-STOP', title: '2 stops locked in route', compactBody: 'Home → Office → Cafe', expandedBody: 'Upfront fare covers both intermediate stops with grace waiting time.', badge: '2 STOPS', ctaPrimary: 'Route' },
  { category: 'schedule', visual: 'whiteStripe', eyebrow: 'STOP 1', title: 'Reached Stop 1', compactBody: '3 min free wait active', expandedBody: 'Swipe or inform captain once ready to continue to next destination.', badge: 'STOP 1', ctaPrimary: 'Continue' },
  { category: 'schedule', visual: 'amber', eyebrow: 'WAITING', title: 'Extra wait started', compactBody: '₹2/min after grace window', expandedBody: 'Continue trip anytime to keep waiting charges minimal.', badge: 'WAIT', ctaPrimary: 'View' },
  { category: 'schedule', visual: 'midnight', eyebrow: 'FLIGHT TIP', title: 'Leave 15 min earlier?', compactBody: 'Rain slowing highway', expandedBody: 'Live forecast shows slower traffic near airport expressway.', badge: 'RAIN', ctaPrimary: 'Adjust' },
  { category: 'schedule', visual: 'obsidian', eyebrow: 'RENTAL', title: '4-hr rental starts soon', compactBody: '40 km package active', expandedBody: 'Driver waiting with clean vehicle. Extra km/hr billed transparently.', badge: '4 HR', ctaPrimary: 'Track' },
  { category: 'schedule', visual: 'pastel', eyebrow: 'RENTAL END', title: '30 min left in rental', compactBody: 'Extend hourly if needed', expandedBody: 'Add 1–2 extra hours in 1 tap before your package timer completes.', badge: '30m', ctaPrimary: 'Extend' },

  // ---- SYSTEM (10) ----
  { category: 'system', visual: 'island', eyebrow: 'SYNCED', title: 'All data live & synced', compactBody: 'Server version 2026.12', expandedBody: 'Policies, FAQ, fares and rewards are up to date with Kwiqdo servers.', badge: 'LIVE' },
  { category: 'system', visual: 'amber', eyebrow: 'OFFLINE', title: 'Working offline mode', compactBody: 'Changes queued safely', expandedBody: 'We auto-sync saved places and pending actions once internet returns.', badge: 'QUEUE' },
  { category: 'system', visual: 'pastel', eyebrow: 'ONLINE', title: 'Back online!', compactBody: 'Queued actions synced', expandedBody: 'Real-time captain locations and locked quotes are active again.', badge: 'OK' },
  { category: 'system', visual: 'amber', eyebrow: 'GPS WEAK', title: 'Low GPS accuracy', compactBody: 'Drag map pin to confirm', expandedBody: 'Move near an open area or adjust the pin manually for exact pickup.', badge: 'PIN', ctaPrimary: 'Pin Map', has3d: 'location' },
  { category: 'system', visual: 'crimson', eyebrow: 'ALERTS OFF', title: 'Push notifications muted', compactBody: 'Enable for arrival alerts', expandedBody: 'You may miss captain arrival alerts while your screen is locked.', badge: 'FIX', ctaPrimary: 'Settings' },
  { category: 'system', visual: 'midnight', eyebrow: 'UPDATE', title: 'New version available', compactBody: 'Faster maps & savings UI', expandedBody: 'Update to enjoy smoother 3D map tiles and instant Pass shortcuts.', badge: 'NEW', ctaPrimary: 'Update' },
  { category: 'system', visual: 'whiteStripe', eyebrow: 'MAINTENANCE', title: 'Brief server check tonight', compactBody: '02:00–02:15 AM IST', expandedBody: 'Booking resumes automatically after quick reliability upgrade.', badge: 'INFO' },
  { category: 'system', visual: 'emerald', eyebrow: 'TIP', title: 'Save Home for 1-tap rides', compactBody: 'Skip typing every day', expandedBody: 'Pin Home & Work with exact GPS coordinates inside Saved Addresses.', badge: 'TIP', ctaPrimary: 'Add Pin', has3d: 'location' },
  { category: 'system', visual: 'obsidian', eyebrow: 'LANGUAGE', title: 'Language updated live', compactBody: 'Display preference saved', expandedBody: 'Switch anytime between English, Hindi, Telugu, Tamil, and Kannada.', badge: 'LOCALE' },
  { category: 'system', visual: 'amber', eyebrow: 'BATTERY', title: 'Battery saver active', compactBody: 'Unrestrict app for alerts', expandedBody: 'Allow unrestricted background battery so lock-screen alerts arrive reliably.', badge: 'TIP', ctaPrimary: 'Fix' },
];

export const NOTIFICATION_CATALOG_84: NotifCatalogItem[] = SEEDS.map((seed, index) => {
  const num = String(index + 1).padStart(2, '0');
  return {
    ...seed,
    id: `nc_${num}`,
    num,
    ctaPrimary: seed.ctaPrimary ?? 'View',
    pushTitle: seed.pushTitle ?? seed.title,
    pushBody: seed.pushBody ?? seed.expandedBody,
  };
});
