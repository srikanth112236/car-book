# Store Listing — Kwiqdo Customer App (`com.kwiqdo.customer`)

> Generated with `product-marketing` (`.agents/brands/kwiqdo/product-marketing.md`) + `aso` (Challenger tier) + `copywriting` skills.
> **Version:** `1.0.2` (`versionCode: 4`) · **Bundle / Package:** `com.kwiqdo.customer` · **Mode:** Pilot launch (no Customer Pass claims while `RIDES_PASS_ENABLED=false`).

---

## Google Play Store Metadata

- **App Title (`30 / 30` chars):**
  ```text
  Kwiqdo: Bike, Auto & Cab Rides
  ```
- **Short Description (`76 / 80` chars):**
  ```text
  Book rides, send parcels & rent vehicles. Locked fares, zero surprise surge.
  ```
- **Category:** Maps & Navigation (alternate: Auto & Vehicles)
- **Tags:** `Taxi`, `Ride sharing`, `Parcel delivery`, `Car rental`, `Local transport`
- **What's New (`v1.0.2`):**
  ```text
  • Cleaner Home dashboard with larger tap targets and clearer text
  • Upgraded Choose-a-Ride Fare & Slab Breakdown showing every rupee upfront
  • Bike & Auto presets updated for predictable city trips
  • Bug fixes and faster map pickup recentering
  ```

### Full Description (Ready to Paste — replace `[VERIFY]` tags before publishing)

```text
Locked fares on Bike, Auto, Cab & Parcel. Zero hidden surge, live GPS tracking.
Kwiqdo is one calm, clear mobility app for daily rides, parcel delivery, and vehicle rentals in Bangalore and growing Indian corridors [VERIFY active city list before publishing].

SEE THE FULL BILL BEFORE YOU BOOK
Every ride quote is locked on the server before you confirm. Open the Fare & Slab Breakdown to check your exact base fare, included km, per-km rate, platform fee, and night rule (1.25× between 22:00 and 05:00 IST) with zero surprise add-ons.

NO EXTRA TIME CHARGE ON BIKE & AUTO
Short traffic-heavy trips should not cost extra every minute. Kwiqdo Bike and Auto rate-card presets charge ₹0/min on distance travel so your daily commute stays predictable.

CHOOSE THE RIGHT RIDE IN ONE TAP
• Bike & Two-Wheelers: Scooty, Bike Lite, Bike — quick solo rides to beat traffic
• Auto: E-Auto and Auto — comfortable everyday three-wheeler rides
• Cabs: Cab Economy, Cab Mini, Cab Prime (AC sedan), and Cab XL (6-seater SUV)
• Parcel Delivery: Point-to-point local parcel drops with OTP-verified pickup and drop
• Vehicle Rentals: Two-wheeler and car rental options with clear KYC and handover records [VERIFY launch availability]

FIRST-MONTH WELCOME SAVINGS
Save 5% on rides #1, #3, and #5 (up to ₹30 per ride, ₹149 monthly cap — IST calendar month). Every discount line shows clearly in your fare breakdown and receipt.

BUILT FOR TRUST & SAFETY
• 4-digit OTP verification before every ride starts and every parcel handover
• Live GPS route tracking from pickup to drop
• Clear digital receipts and in-app support inbox
• Verified Pilots (drivers) with progressive daily commission slabs (15% → 12% → 10%) so Pilots keep more of every fare

DESIGNED FOR EVERY GENERATION
Large, easy-to-tap buttons (44px+), high-contrast readable text, and a calm screen layout without loud pop-ups or ad clutter—made for students, office commuters, and older family members alike.

AVAILABLE IN
Bangalore & select Tier-1, Tier-2, and Tier-3 pilot corridors [VERIFY exact active cities and launch date before publishing].

Need help? Open Support inside the app anytime.
```

---

## Apple App Store Metadata

- **Name (`30 / 30` chars):** `Kwiqdo: Bike, Auto & Cab Rides`
- **Subtitle (`30 / 30` chars):** `Locked Fares, Parcel & Rentals`
- **Promotional Text (`139 / 170` chars):**
  `Locked fares on Bike, Auto, Cab & Parcel with zero surprise surge. Check your exact km slab and fee before you tap Book.`
- **Keywords (`99 / 100` chars, no spaces after commas):**
  `bike taxi,auto booking,cab ride,parcel delivery,bike rental,car rental,bangalore,low fare,live track`

---

## 6 Screenshot Captions (Outcome-First — First 3 Win Search)

| # | Headline | Sub-caption | Screen to Capture |
| --- | --- | --- | --- |
| 1 | Locked fares before you book | Bike, Auto, Cab & Parcel in one calm app | `src/app/(tabs)/home.tsx` (40% snap, north-up map) |
| 2 | See every rupee upfront | Base fare, km slab, fee & savings clearly shown | `FareSlabBreakdown.tsx` drawer open on live quote |
| 3 | ₹0/min time charge on Bike & Auto | Beat city traffic without surprise meter jumps | `src/app/ride/confirm.tsx` vehicle selector |
| 4 | OTP pickup. Live GPS tracking. | Verified Pilots and real-time route to drop-off | `src/app/ride/active.tsx` live ride screen |
| 5 | Send parcels with drop proof | Point-to-point delivery tracked step by step | `src/app/(tabs)/parcel.tsx` |
| 6 | Calm design for everyone | Large buttons, clear prices, zero ad clutter | `src/app/(tabs)/home.tsx` expanded 72% snap |

- **Feature Graphic (`1024×500` exact):** Emerald `#005D42` badge + `"Locked fares on Bike, Auto, Cab & Parcel"` on `#F6FBF5` surface with 3D Bike, Auto, and Cab assets.

---

## Store Review & Policy Notes
- **Fixed in `app.json`:** Customer `locationWhenInUsePermission` / `locationAlwaysAndWhenInUsePermission` previously had copy-pasted Captain delivery text — updated to customer pickup/ride/parcel tracking copy.
- **Note on Background Location:** Confirm whether `ACCESS_BACKGROUND_LOCATION` is strictly needed for the customer app (`com.kwiqdo.customer`). Google Play requires a prominent in-app disclosure + video proof if enabled.
- **Pre-publish `[VERIFY]` checks:** Active city list, live MongoDB `perMinPaise: 0` on Bike/Auto before claiming `₹0/min` in Screenshot #3, Data Safety form, and public Privacy Policy URL.
