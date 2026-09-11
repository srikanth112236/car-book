# Backend Phase 09 --- Settings, Multi-Branch and Feature Flags

## Company Settings

Support: - company profile - logo - address - contact - tax - currency -
timezone - booking rules - cancellation - reward rules - referral
rules - payment settings - notification settings - integrations

## Multi-Branch

Data model supports branches.

When enabled: - create/edit/deactivate branches - assign users - assign
vehicles - assign drivers - scope leads - scope bookings - branch
reports

When disabled: - branch management API unavailable - branch UI hidden -
single-company workflow remains normal

## Developer-Controlled Feature Flags

Example:

``` text
multiBranch
customerPortal
rewards
referrals
onlinePayments
advancedReports
```

These are NOT ordinary admin settings.

Developer/system operator controls them.

## Enforcement

Feature flags must be enforced in backend guards/services and reflected
in frontend visibility.

Frontend hiding alone is insufficient.

## Acceptance

Enabling multi-branch works without code changes. Disabling it blocks
functionality. Normal company admin cannot change developer feature
flags.
