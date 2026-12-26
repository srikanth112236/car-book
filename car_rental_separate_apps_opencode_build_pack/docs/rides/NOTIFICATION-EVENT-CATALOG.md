# Notification Event Catalog (Phase 0 — frozen contract)

Source of truth: `car-rental-backend/src/push/notification-event-catalog.ts`
Preference mapping: `car-rental-backend/src/push/notification-preferences.rules.ts`
App parity: `car-rental-captain/src/lib/notification-catalog-parity.test.mjs`, `car-rental-mobile/src/lib/notification-catalog-parity.test.mjs`
Deep links: customer `wheelhouse://`, captain `wheelhouse-captain://`

**Totals:** 86 events — 51 customer, 35 captain. Prefixes: `advance.`, `captain.`, `chat.`, `commission.`, `commute.`, `delivery.`, `discount.`, `dispute.`, `earnings.`, `favorite_captain.`, `free_day.`, `milestone.`, `offer.`, `pass.`, `payment.`, `payout.`, `rating.`, `referral.`, `rewards.`, `ride.`, `safety.`, `savings.`, `shift.`, `streak.`, `system.`, `tier.`.

## Policy rules frozen in this catalog

- `category`: preference category (`offers | rewards | payouts | rides | marketing`) or `—` (unmapped / always allowed). `critical` (`rides`, `offers`) bypass quiet hours but still respect an explicit category push-off.
- `topic`: engagement topic opt-in (`commuteReminders | offersAndSavings | milestoneAlerts`) or `—`. Mapping mirrors the app `notificationTopicForEvent` exactly.
- `channels`: `inbox` (in-app notification row), `push` (FCM device push), `sms` (fallback only for critical events: `offer.ride_offer`, `safety.sos_*`, `delivery.offer_received`).
- `priority`: `silent` (data-only ongoing update, never creates inbox noise) | `normal` | `high` | `critical` (full-screen/time-sensitive).
- `dedupe`: deterministic key template — webhook/retry/scheduler replays collapse to one notification.
- `title/body/i18nKey`: default copy templates with camelCase `{placeholders}`; i18n keys start with `notifications.`.
- Marketing pushes are not in the catalog; both apps reject `marketing.*` events.

## Customer events (51)

| Event | Category | Topic | Critical | Priority | Channels | Deep link | Dedupe |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ride.booked` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}` | `ride:{rideId}:booked` |
| `ride.driver_assigned` | rides | — | yes | high | inbox+push | `wheelhouse://ride/{rideId}` | `ride:{rideId}:{seq}:driver_assigned` |
| `ride.en_route_pickup` | rides | — | no | silent (silent) | push | `wheelhouse://ride/{rideId}` | `ride:{rideId}:{seq}:en_route` |
| `ride.driver_arrived` | rides | — | yes | critical | inbox+push | `wheelhouse://ride/{rideId}` | `ride:{rideId}:{seq}:arrived_pickup` |
| `ride.started` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}` | `ride:{rideId}:{seq}:started` |
| `ride.arrived_drop` | rides | — | yes | high | inbox+push | `wheelhouse://ride/{rideId}` | `ride:{rideId}:{seq}:arrived_drop` |
| `ride.payment_pending` | rides | — | yes | high | inbox+push | `wheelhouse://ride/{rideId}/payment` | `ride:{rideId}:{seq}:payment_pending` |
| `ride.payment_failed` | rides | — | yes | high | inbox+push | `wheelhouse://ride/{rideId}/payment` | `ride:{rideId}:payment_failed:{seq}` |
| `ride.completed` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}/receipt` | `ride:{rideId}:completed` |
| `ride.cancelled_by_driver` | rides | — | yes | critical | inbox+push | `wheelhouse://ride/{rideId}` | `ride:{rideId}:cancelled_driver` |
| `ride.cancelled_by_customer` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}` | `ride:{rideId}:cancelled_customer` |
| `ride.no_driver_found` | rides | — | no | high | inbox+push | `wheelhouse://book?repeat=last` | `ride:{rideId}:no_driver_found` |
| `ride.no_show` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}` | `ride:{rideId}:no_show` |
| `ride.expired` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}` | `ride:{rideId}:expired` |
| `ride.refund_processed` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}/receipt` | `ride:{rideId}:refund_processed` |
| `ride.split_invite_expired` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}/payment` | `ride:{rideId}:split_invite_expired` |
| `ride.split_invite_paid` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}/payment` | `ride:{rideId}:split_invite_paid:{inviteId}` |
| `ride.split_paid` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}/receipt` | `ride:{rideId}:split_paid` |
| `ride.split_invite_failed` | rides | — | no | high | inbox+push | `wheelhouse://ride/{rideId}/payment` | `ride:{rideId}:split_invite_failed:{inviteId}` |
| `ride.scheduled_reminder` | rides | commuteReminders | no | high | inbox+push | `wheelhouse://ride/scheduled` | `ride:{rideId}:scheduled_reminder:{slot}` |
| `ride.scheduled_confirmed` | rides | commuteReminders | no | normal | inbox+push | `wheelhouse://ride/scheduled` | `ride:{rideId}:scheduled_confirmed` |
| `ride.recurring_cancelled` | rides | commuteReminders | no | normal | inbox+push | `wheelhouse://ride/scheduled` | `ride:{rideId}:recurring_cancelled` |
| `payment.receipt_ready` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}/receipt` | `payment:{rideId}:receipt_ready` |
| `payment.refund_initiated` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}/receipt` | `payment:{rideId}:refund_initiated:{refundId}` |
| `payment.prepaid_captured` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}` | `payment:{rideId}:prepaid_captured` |
| `payment.pending_reminder` | rides | — | yes | high | inbox+push | `wheelhouse://ride/{rideId}/payment` | `payment:{rideId}:pending_reminder:{slot}` |
| `savings.unlocked` | rewards | offersAndSavings | no | normal | inbox+push | `wheelhouse://rewards` | `savings:{walletId}:unlocked` |
| `discount.reminder` | rewards | offersAndSavings | no | normal | inbox+push | `wheelhouse://rewards` | `discount:reminder:{stampNumber}:{istDate}` |
| `discount.unlocked` | rewards | offersAndSavings | no | normal | inbox+push | `wheelhouse://rewards` | `discount:{couponId}:unlocked` |
| `discount.expiring` | rewards | offersAndSavings | no | normal | inbox+push | `wheelhouse://rewards` | `discount:{couponId}:expiring:{validUntil}` |
| `pass.purchased` | rewards | offersAndSavings | no | normal | inbox+push | `wheelhouse://pass` | `pass:{passId}:purchased` |
| `pass.expiring` | rewards | offersAndSavings | no | normal | inbox+push | `wheelhouse://pass` | `pass:{passId}:expiring:{daysLeft}d` |
| `pass.autopay_success` | rewards | offersAndSavings | no | normal | inbox+push | `wheelhouse://pass` | `pass:{passId}:autopay:{periodKey}` |
| `pass.autopay_failed` | rewards | offersAndSavings | no | high | inbox+push | `wheelhouse://pass` | `pass:{passId}:autopay_failed:{periodKey}` |
| `pass.upsell` | rewards | offersAndSavings | no | normal | inbox+push | `wheelhouse://pass` | `pass:upsell:{istMonth}` |
| `referral.rewarded` | rewards | offersAndSavings | no | normal | inbox+push | `wheelhouse://invite?code={code}` | `referral:{referralId}:rewarded` |
| `tier.level_up` | rewards | milestoneAlerts | no | normal | inbox+push | `wheelhouse://rewards` | `tier:{istMonth}:level_up:{tier}` |
| `streak.at_risk` | rewards | milestoneAlerts | no | normal | inbox+push | `wheelhouse://rewards` | `streak:{istDate}:at_risk` |
| `rewards.weekly_recap` | rewards | offersAndSavings | no | normal | inbox+push | `wheelhouse://rewards` | `rewards:weekly_recap:{istWeek}` |
| `commute.morning` | — | commuteReminders | no | normal | inbox+push | `wheelhouse://book?repeat=last` | `commute:morning:{istDate}` |
| `commute.evening` | — | commuteReminders | no | normal | inbox+push | `wheelhouse://book?repeat=reverse` | `commute:evening:{istDate}` |
| `favorite_captain.nearby` | — | commuteReminders | no | normal | inbox+push | `wheelhouse://book?repeat=last&captainId={captainId}` | `favorite_captain:{captainId}:{istDate}` |
| `safety.sos_acknowledged` | rides | — | yes | high | inbox+push+sms | `wheelhouse://ride/sos/{rideId}` | `safety:{rideId}:sos_acknowledged` |
| `dispute.resolved` | rides | — | no | normal | inbox+push | `wheelhouse://support` | `dispute:{disputeId}:resolved` |
| `rating.requested` | rides | — | no | normal | inbox+push | `wheelhouse://ride/{rideId}/receipt` | `rating:{rideId}:requested` |
| `chat.message` | — | — | no | high | push | `wheelhouse://ride/chat/{rideId}` | `chat:{rideId}:{messageId}` |
| `delivery.rider_assigned` | rides | — | yes | normal | inbox+push | `wheelhouse://parcel/{parcelId}` | `delivery:{parcelId}:rider_assigned` |
| `delivery.picked_up` | rides | — | no | normal | inbox+push | `wheelhouse://parcel/{parcelId}` | `delivery:{parcelId}:picked_up` |
| `delivery.delivered` | rides | — | no | normal | inbox+push | `wheelhouse://parcel/{parcelId}` | `delivery:{parcelId}:delivered` |
| `delivery.rto_initiated` | rides | — | yes | high | inbox+push | `wheelhouse://parcel/{parcelId}` | `delivery:{parcelId}:rto_initiated` |
| `delivery.failed` | rides | — | yes | high | inbox+push | `wheelhouse://parcel/{parcelId}` | `delivery:{parcelId}:failed` |

## Captain events (35)

| Event | Category | Topic | Critical | Priority | Channels | Deep link | Dedupe |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `offer.ride_offer` | offers | — | yes | critical | inbox+push+sms | `wheelhouse-captain://offer/{offerId}` | `offer:{offerId}` |
| `offer.ride_offer_cancelled` | offers | — | no | normal | inbox | `wheelhouse-captain://home` | `offer:{offerId}:cancelled` |
| `ride.cancelled_by_customer` | rides | — | yes | high | inbox+push | `wheelhouse-captain://ride/{rideId}` | `ride:{rideId}:cancelled_customer` |
| `ride.no_show_customer` | rides | — | no | normal | inbox+push | `wheelhouse-captain://ride/{rideId}` | `ride:{rideId}:no_show_customer` |
| `ride.payment_failed` | rides | — | yes | high | inbox+push | `wheelhouse-captain://ride/{rideId}` | `ride:{rideId}:payment_failed:{seq}` |
| `payment.collected` | rides | — | no | normal | inbox+push | `wheelhouse-captain://ride/{rideId}` | `payment:{rideId}:collected:{paymentReference}` |
| `ride.scheduled_assigned` | rides | commuteReminders | no | normal | inbox+push | `wheelhouse-captain://ride/{rideId}` | `ride:{rideId}:scheduled_assigned` |
| `payout.credited` | payouts | — | no | normal | inbox+push | `wheelhouse-captain://earnings` | `payout:{payoutId}:credited` |
| `payout.failed` | payouts | — | no | high | inbox+push | `wheelhouse-captain://earnings` | `payout:{payoutId}:failed` |
| `payout.scheduled` | payouts | — | no | normal | inbox | `wheelhouse-captain://earnings` | `payout:{payoutId}:scheduled` |
| `earnings.adjustment` | payouts | — | no | normal | inbox+push | `wheelhouse-captain://earnings` | `earnings:adjustment:{entryId}` |
| `earnings.penalty` | payouts | — | no | normal | inbox+push | `wheelhouse-captain://earnings` | `earnings:penalty:{penaltyId}` |
| `advance.offer` | payouts | — | no | normal | inbox+push | `wheelhouse-captain://advances` | `advance:{advanceId}:offer` |
| `advance.repayment_due` | payouts | — | no | high | inbox+push | `wheelhouse-captain://advances` | `advance:{advanceId}:repayment_due:{installmentNumber}` |
| `milestone.unlocked` | rewards | milestoneAlerts | no | normal | inbox+push | `wheelhouse-captain://rewards` | `milestone:{grantId}:unlocked` |
| `milestone.progress_nudge` | rewards | milestoneAlerts | no | normal | inbox+push | `wheelhouse-captain://rewards` | `milestone:{ruleId}:{thresholdKey}:{periodKey}` |
| `commission.free_day_activated` | rewards | milestoneAlerts | no | normal | inbox+push | `wheelhouse-captain://rewards/free-day` | `free_day:{activationId}:activated` |
| `free_day.expiry_reminder` | rewards | milestoneAlerts | no | normal | inbox+push | `wheelhouse-captain://rewards/free-day` | `free_day:{creditId}:{daysLeft}d` |
| `referral.rewarded` | rewards | offersAndSavings | no | normal | inbox+push | `wheelhouse-captain://rewards` | `referral:{referralId}:rewarded` |
| `tier.level_up` | rewards | milestoneAlerts | no | normal | inbox+push | `wheelhouse-captain://milestones` | `tier:{istMonth}:level_up:{tier}` |
| `captain.morning_kickoff` | — | commuteReminders | no | normal | inbox+push | `wheelhouse-captain://home` | `captain:morning_kickoff:{istDate}` |
| `captain.afternoon_parcels` | — | commuteReminders | no | normal | inbox+push | `wheelhouse-captain://jobs` | `captain:afternoon_parcels:{istDate}` |
| `captain.slab_nudge` | — | milestoneAlerts | no | normal | inbox+push | `wheelhouse-captain://home` | `captain:slab_nudge:{istDate}:{slabNumber}` |
| `captain.milestone_nudge` | — | milestoneAlerts | no | normal | inbox+push | `wheelhouse-captain://rewards` | `captain:milestone_nudge:{istDate}:{ruleId}` |
| `captain.free_day_expiry` | rewards | milestoneAlerts | no | normal | inbox+push | `wheelhouse-captain://rewards/free-day` | `captain:free_day_expiry:{istDate}` |
| `captain.zone_busy` | — | commuteReminders | no | normal | inbox+push | `wheelhouse-captain://home` | `captain:zone_busy:{istDate}` |
| `captain.weekly_recap` | rewards | milestoneAlerts | no | normal | inbox+push | `wheelhouse-captain://earnings` | `captain:weekly_recap:{istWeek}` |
| `shift.window_starting` | — | commuteReminders | no | normal | inbox+push | `wheelhouse-captain://shift-planner` | `shift:{istDate}:{startHour}:window_starting` |
| `safety.sos_triggered` | rides | — | yes | critical | inbox+push+sms | `wheelhouse-captain://ride/{rideId}` | `safety:{rideId}:sos_triggered` |
| `dispute.opened` | rides | — | no | normal | inbox+push | `wheelhouse-captain://support` | `dispute:{disputeId}:opened` |
| `rating.requested` | rides | — | no | normal | inbox+push | `wheelhouse-captain://ride/{rideId}` | `rating:{rideId}:captain_requested` |
| `chat.message` | — | — | no | high | push | `wheelhouse-captain://chat/{rideId}` | `chat:{rideId}:{messageId}` |
| `system.kyc_verified` | — | — | no | normal | inbox+push | `wheelhouse-captain://home` | `system:{riderId}:kyc_verified:{documentVersion}` |
| `system.kyc_action_required` | — | — | no | high | inbox+push | `wheelhouse-captain://kyc` | `system:{riderId}:kyc_action_required:{documentVersion}` |
| `delivery.offer_received` | offers | — | yes | critical | inbox+push+sms | `wheelhouse-captain://jobs` | `delivery_offer:{offerId}` |

## How to change the contract safely

1. Edit `notification-event-catalog.ts` and, if a new prefix/mapping is added, update `notificationCategoryForEvent` / `notificationTopicForEvent` in `notification-preferences.rules.ts` and both apps' `notification-prefs-rules.ts`.
2. Update route handling in both apps' `pushPolicy.ts` (kept identical) when adding a deep link.
3. Update the frozen parity tables in both apps' `notification-catalog-parity.test.mjs` (regenerate from the catalog) and the snapshot in `notification-event-catalog.spec.ts` (`npx jest src/push/notification-event-catalog.spec.ts -u`).
4. This document is generated from the catalog and must be refreshed in the same change.

Validation status: validated by `notification-event-catalog.spec.ts` (invariants + category/topic parity against `notification-preferences.rules.ts`).
App parity: every event is allowed, routed, and preference-mapped in both apps (`notification-catalog-parity.test.mjs`).
