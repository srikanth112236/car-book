# WheelHouse Rewards v3 — UI Mockups & Copy Deck (Phase 7)

Status: **Locked v3 copy** — matches the implemented Admin/Superadmin, Captain app + PWA, and Customer app + portal surfaces. Money is integer paise formatted as INR; all eligibility and caps are server-computed.

## 1. Shared v3 copy

- **Captain thresholds:** `400 trips/month → 1 free-day credit`; `1,300 trips/quarter → 2 free-day credits`; `2,500 / half-year → 5`; `5,000 / year → 14`.
- **Free-day credits:** “0% commission for the whole IST day. Earlier trips today are refunded automatically. Credits expire 90 days after grant (program default; per-rule override).”
- **Customer No Pass:** “5% off on completed rides 1, 3 and 5 each IST month · up to ₹30/ride · up to ₹199/month.”
- **Customer With Pass:** “10% off every ride · up to ₹50/ride · up to ₹399/month · Pass ₹99/month.”
- **Funding/base:** “Platform-funded discount applied to fare before tax/fees. Captain commission stays calculated on the original gross fare.”
- **Lifecycle:** “Reserved at booking, committed on ride completion, reversed on cancel/refund/dispute. Unused monthly cap expires at month end.”
- **Legacy v2 cashback:** “Legacy cashback history — read-only. Legacy v2 cashback is no longer granted or redeemed. New rides use instant ride discounts; unused legacy cashback does not pay out as cash.”

## 2. Admin / Superadmin

### Program Editor — Customer discounts tab
```
[Captain rules] [Commission slabs] [Customer discounts] [Budget & schedule] [Simulator]
┌──────────────────────────────────────────────────────────────────────┐
│ Customer instant ride discounts (v3)                                 │
│ Platform-funded discount applied to ride fare before tax/fees.      │
│ No Pass: 5% on completed rides 1, 3, 5. With ₹99 Pass: 10% every ride.│
│                                                                      │
│ No-Pass discount (%) [ 5 ]          Pass discount (%) [ 10 ]         │
│ Eligible ride numbers [ 1, 3, 5 ]   [x] Pass applies on every ride  │
│ No-Pass per-ride cap (₹) [ 30 ]     No-Pass monthly cap (₹) [ 199 ] │
│ Pass per-ride cap (₹) [ 50 ]        Pass monthly cap (₹) [ 399 ]    │
│ Funding: platform · base: fare_before_tax · Pass ₹99/month           │
│                                                    [ Save discounts ]│
└──────────────────────────────────────────────────────────────────────┘
Legacy v2 customer cashback rules: Inactive · Legacy · read-only (no Add/Edit)
```

### Program Editor — Schedule & Simulator
- Schedule: “Legacy cashback budget cap (₹, 0 = auto 35% of gross commission)”; “Legacy v2 cashback: settle unused remainder at month end as cash payout (default off)”; free-day credit expiry days.
- Simulator customer inputs: Pass active toggle, completed ride ordinal, ride fare before tax (₹), discount already used this month (₹).
- Simulator discount preview card: “Customer ride discount preview” badge “₹X applied / Not eligible”, rule label, rate, per-ride cap, monthly cap/used/reserved/remaining, funding/base.
- Simulator captain output: rule progress, estimated bonuses, free-day credits, slab commission.

### Grants & Budget page
```
┌──────────────────────────────────────────────────────────────────────┐
│ Captain Rewards % of gross commission                 [18.4% · YELLOW]│
│ Alert thresholds: yellow at ≥18%, red at ≥22% of monthly gross       │
│ commission.                                                          │
│ Gross commission ₹X     Captain rewards cost ₹Y     Rewards % 18.4%  │
└──────────────────────────────────────────────────────────────────────┘
```
- Alert card tint: yellow ≥18%, red ≥22%; `ok` otherwise.
- Superadmin monthly budget table adds `Captain Rewards %` column with the same tone.

## 3. Captain app + PWA

### Milestones screen
- Hero: “TOTAL REWARDS EARNED” with bonuses + commission saved; free-day credits summary.
- Tabs: Daily / Weekly / Monthly / Long-term / Wallet.
- Empty daily state: “No free-day credits yet. Complete 400 trips in a month (or 1,300 in a quarter) to earn credits — credits expire 90 days after they are granted.”
- Stat card: “FREE-DAY CREDITS … Earn at 400 monthly trips”.
- Rule cards show progress, reward, reset countdown, anti-gaming gate box (acceptance ≥70%, cancel ≤10%) and expiry override where configured.
- Push deep links: progress nudge/slab change → rewards/milestones; free-day expiry/activation → free-day wallet.

### Free-day wallet
- Hero: available credits / active today 0% commission; expiry countdown; “Complete 400 trips in a month (or 1,300 in a quarter) to earn your first free-day credit.”
- Rules list: 1 credit = 1 commission-free IST day; earlier trips refunded; 90-day expiry; “400 trips/month → 1 credit · 1,300 in 3 months → 2 · 2,500 in 6 months → 5 · 5,000/year → 14.”
- PWA panel supports `?tab=wallet` deep link and refreshes on foreground rewards/free-day pushes.

## 4. Customer app + portal

### Savings & Discounts page
```
┌──────────────────────────────────────────────────────────────────────┐
│ Instant ride discounts · IST month                                   │
│ Savings & Ride Discounts                                             │
│ ┌──────────────────────────────────────────────────────────────────┐ │
│ │ YOUR MONTHLY SAVINGS                                             │ │
│ │ ₹45                                                              │ │
│ │ Ride #5 qualifies · 5% off on rides 1, 3, 5                      │ │
│ │ [4 completed rides this month] [2026-12] [No Pass]               │ │
│ └──────────────────────────────────────────────────────────────────┘ │
│ Your instant discount: [With Pass 10% every ride] [No Pass 5% …]     │
│ This month's discount cap: ₹45 applied of ₹199 cap · ₹154 left       │
│ Recent ride discounts: Ride #3 · 5% off on rides 1,3,5 · Applied −₹X │
│ Legacy cashback history [Read-only]                                  │
│ How ride discounts work: completed/settled rides only; caps;         │
│ platform-funded; reserved → committed → reversed; unused expires.    │
└──────────────────────────────────────────────────────────────────────┘
```

### Ride quote / payment / receipt
- Quote category card: net payable after discount + “₹X instant ride discount applied” + “Ride discount” pill.
- Quote breakdown: `Ride discount — 5% off on rides 1, 3, 5` as a green negative line, then “Total payable after discount”.
- Payment card: “Locked fare (before discount)”, “Amount due” (net), discount banner `{label}: −₹X (platform-funded)`.
- Receipt: “Total after discount”, discount line from `savingsLines` (`RIDE_DISCOUNT`), legacy cashback never shown as active.
- Pass screen: “₹0 platform fee + 10% instant discount every ride”; benefits list includes 10% every ride (₹50/ride, ₹399/month) and No Pass 5% rides 1,3,5 (₹30/ride, ₹199/month); legacy cashback disclosure suppressed.

## 5. Legacy booking points ledger
- Portal Rewards page link copy: “View instant ride discounts, monthly caps & legacy savings”.
- Booking points ledger remains separate; no v2 cashback redemption or month-end cash payout is shown.
