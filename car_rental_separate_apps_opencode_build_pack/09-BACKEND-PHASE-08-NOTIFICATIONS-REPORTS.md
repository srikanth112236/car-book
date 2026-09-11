# Backend Phase 08 --- Notifications, Jobs and Reports

## Events

Implement domain events for: - lead.created - lead.assigned -
followup.due - quote.sent - quote.accepted - booking.created -
booking.confirmed - booking.cancelled - payment.received -
driver.assigned - driver.accepted - driver.arrived - ride.started -
ride.completed - invoice.created - reward.earned - referral.rewarded -
review.requested - document.expiring

## Channels

Create provider abstraction for: - in-app - email - SMS - WhatsApp -
push

## Jobs

Redis + BullMQ: - follow-ups - notification delivery - retries - review
requests - document expiry - reward expiry

## Socket.IO

Real-time: - lead assignment - booking status - driver assignment - ride
status - notification events

## Reports

Provide backend queries for: - bookings - revenue - leads - lead
conversion - fleet utilization - driver performance - customers -
rewards - referrals

All report queries must be paginated/filtered where applicable.

## Acceptance

Notifications retry safely. Events are idempotent. Reports respect
company/branch permissions.
