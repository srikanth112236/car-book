# Backend Phase 07 --- Rewards and Referrals

## Reward Account

Store: - currentBalance - lifetimeEarned - lifetimeRedeemed

But treat the ledger as the source of truth for mutations.

## Reward Ledger

Transaction types:

``` text
ride_earned
referral_earned
promotional
redeemed
expired
manual_adjustment
reversal
```

Each transaction records: - customer - points - balance after -
booking/referral if applicable - expiry - description - actor

## Reward Configuration

Admin controls: - spend required - points earned - minimum booking -
redemption unit - value per unit - maximum redemption percentage -
expiry - cancellation/refund behavior

Example:

``` text
₹100 = 10 points
100 points = ₹50
Max redemption = 30%
```

## Redemption

Backend validates: - balance - expiry - booking eligibility - maximum
redemption - idempotency

Store redemption snapshot on booking.

## Referral

Customer gets unique referral code.

Lifecycle:

``` text
Referral
→ New customer
→ Qualifying booking
→ Payment
→ Completed ride
→ Rewards released
```

Do not reward merely on lead creation.

## Referral Configuration

Admin controls: - referrer points - referred customer points - minimum
booking - qualifying status - campaign dates - limits

## Acceptance

No negative balance. No duplicate reward events. Referral abuse controls
exist. Refund can reverse earned points.
