# Backend Phase 03 --- Leads and Customers

## Lead Sources

Support: - company website API - website form - phone/manual -
WhatsApp/manual - referral - other configurable source

## Lead

Fields:

``` text
companyId
branchId
leadNumber
source
sourceDetails
customerId
name
phone
email
pickup
drop
travelDate
pickupTime
passengers
vehicleCategory
tripType
estimatedValue
priority
status
assignedUserId
tags
notes
lastContactedAt
nextFollowUpAt
lostReason
createdAt
updatedAt
```

## Status

``` text
New
Contacted
Qualified
Quote Sent
Negotiation
Confirmed
Lost
Cancelled
```

## Activities

Create immutable activity/timeline records.

Types: - created - assigned - contacted - note - quote -
status_changed - followup - booking_created

## Website Lead API

``` text
POST /api/v1/public/leads
```

Secure with: - API key - rate limit - validation - payload size limit -
optional origin restriction - abuse logging

Never allow this endpoint to read private company data.

## Customers

Fields:

``` text
companyId
customerNumber
name
phone
email
address
notes
tags
status
rewardAccountId
referralCode
createdAt
updatedAt
```

## Follow-ups

Support: - create - assign - due date - reminder - complete - reschedule

## Acceptance

Website lead reaches CRM. Lead can be assigned. Lead can convert into
customer. Customer has permanent history.
