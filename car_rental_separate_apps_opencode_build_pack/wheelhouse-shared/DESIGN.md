---
name: "WheelHouse"
description: "Calm, high-contrast Indian mobility and parcel design system built for effortless multi-generational readability in React Native and Expo."
---

## Overview

WheelHouse is a modern Indian ride-hailing and parcel delivery platform covering Bike, Auto, Cab, and Parcel & Delivery across Indian cities. Its visual personality is **calm, trustworthy, and unmistakably clear**—a deliberate departure from cluttered, loud-yellow transit apps.

Designed for **every generation** (from students booking a quick bike ride to older adults booking a cab or tracking a parcel), the system pairs **Minimalism** with **Tonal Layering**: generous whitespace, large 48px+ tap targets, crisp typography, and zero promotional noise. Every visual decision is structured to translate cleanly to React Native and Expo components.

## Colors

The palette centers on **Emerald Mobility**: a crisp, sunlit white-mint surface paired with a deep, reassuring **Emerald** primary (`#005D42` / `#047857`) for primary actions and active states, and a warm **Saffron Amber** accent (`#F59E0B`) used sparingly for high-priority badges, ratings, and parcel alerts.

- **Primary:** Deep emerald anchors the primary booking CTA, active route lines, and selected service tiles with strong WCAG AA+ contrast.
- **Accent & Status:** Warm saffron highlights star ratings and priority delivery tags; semantic error and warning tones are reserved strictly for alerts and cancellations.
- **Neutral Surfaces:** Soft, cool-tinted neutral containers (`surface-container-low`, `surface-container`) separate map overlays, vehicle cards, and bottom sheets without heavy borders.

```yaml
colors:
  accent: "#F59E0B"
  success: "#047857"
  warning: "#D97706"
  light:
    primary: "#005D42"
    on-primary: "#FFFFFF"
    primary-container: "#047857"
    on-primary-container: "#9FFDD3"
    secondary: "#446556"
    on-secondary: "#FFFFFF"
    secondary-container: "#C3E8D4"
    on-secondary-container: "#486A5A"
    tertiary: "#863933"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#A45049"
    on-tertiary-container: "#FFE4E0"
    error: "#BA1A1A"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#93000A"
    background: "#F6FBF5"
    on-background: "#181D1A"
    surface: "#F6FBF5"
    surface-dim: "#D7DBD6"
    surface-bright: "#F6FBF5"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F0F5F0"
    surface-container: "#EBEFEA"
    surface-container-high: "#E5E9E4"
    surface-container-highest: "#DFE4DF"
    on-surface: "#181D1A"
    surface-variant: "#D9E5DD"
    on-surface-variant: "#3E4943"
    outline: "#6E7A73"
    outline-variant: "#BDC9C1"
    inverse-surface: "#2C322E"
    inverse-on-surface: "#EDF2ED"
    inverse-primary: "#7BD8B1"
    shadow: "#000000"
    scrim: "#000000"
  dark:
    primary: "#7BD8B1"
    on-primary: "#003827"
    primary-container: "#047857"
    on-primary-container: "#9FFDD3"
    secondary: "#AACFBC"
    on-secondary: "#153629"
    secondary-container: "#2F5041"
    on-secondary-container: "#9CC0AE"
    tertiary: "#FFB4AC"
    on-tertiary: "#5B1916"
    tertiary-container: "#A45049"
    on-tertiary-container: "#FFE4E0"
    error: "#FFB4AB"
    on-error: "#690005"
    error-container: "#93000A"
    on-error-container: "#FFDAD6"
    background: "#101412"
    on-background: "#DFE4DF"
    surface: "#101412"
    surface-dim: "#101412"
    surface-bright: "#353A37"
    surface-container-lowest: "#0A0F0D"
    surface-container-low: "#181D1A"
    surface-container: "#1C211E"
    surface-container-high: "#262B28"
    surface-container-highest: "#313633"
    on-surface: "#DFE4DF"
    surface-variant: "#3E4943"
    on-surface-variant: "#BDC9C1"
    outline: "#88938C"
    outline-variant: "#3E4943"
    inverse-surface: "#DFE4DF"
    inverse-on-surface: "#2C322E"
    inverse-primary: "#006C4E"
    shadow: "#000000"
    scrim: "#000000"
```

## Typography

To stay effortless for younger commuters and older family members alike, the type system pairs **Plus Jakarta Sans** for friendly, geometric headings with **Instrument Sans** for crisp, open-counter body text and UI labels. **Spline Sans Mono** is used for 4-digit ride OTPs, vehicle license plates, and tracking codes.

All fares (`₹`), distances (`km`), and ETAs (`min`) use `tabular-nums` so numbers align cleanly and never jitter during live updates. Minimum body size on mobile is `14px` to ensure comfortable reading without zooming.

```yaml
typography:
  display-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 40px
    fontWeight: 700
    lineHeight: 46px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 30px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 26px
    letterSpacing: -0.15px
  title-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 0px
  title-md:
    fontFamily: "Instrument Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Instrument Sans"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Instrument Sans"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.2px
  mono-lg:
    fontFamily: "Spline Sans Mono"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 1.5px
  mono-sm:
    fontFamily: "Spline Sans Mono"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0.5px
```

## Layout & Spacing

Mobile screens use a **Fluid Grid** (`390px` baseline) with `16px` outer page margins and a strict `8px` spacing scale (`4px` half-step for micro-alignments). Interactive touch targets—buttons, service tiles, and saved-place rows—maintain a minimum height of `48px` so tapping is effortless on the move.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 20px
  section: 24px
  page-margin: 16px
```

## Elevation & Depth

WheelHouse uses **Tonal Layers** rather than heavy drop shadows or harsh outlines. The base map or background sits at the lowest layer, while cards and input pills step cleanly onto `surface-container-lowest` (`#FFFFFF`) or `surface-container-low` (`#F0F5F0`). Floating map controls and bottom sheets use subtle, diffused ambient elevation (`0 8px 24px -4px rgba(24, 29, 26, 0.08)`) so the interface feels light, airy, and fast on any React Native device.

## Shapes

The shape language is **Rounded Minimal**: generous `24px` top corners on bottom sheets, `14px` corners on service tiles and location cards, and `9999px` pills for primary CTAs and quick-action chips. Borders are omitted on tonal cards by default, using soft surface contrast instead.

```yaml
rounded:
  sm: 8px
  DEFAULT: 12px
  md: 14px
  lg: 18px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Motion is crisp and reassuring. Button presses and service tile selections respond within `100ms` so the app feels immediate, while bottom sheets decelerate smoothly over `240ms`. No elements loop or pulse decoratively; only live ride indicators or active GPS markers animate meaningfully, respecting `prefers-reduced-motion`.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 160ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone of voice:** Warm, direct, and reassuring. Say *"Where are you going?"* or *"Book Bike — ₹45"* instead of marketing slogans or *"Proceed"*.
- **Capitalisation:** Sentence case for headings, labels, and buttons (`Book Auto`, `Saved places`, `Send a parcel`).
- **Terminology:** Consistently use **Bike**, **Auto**, **Cab**, and **Parcel** for services; **Pickup** and **Drop** for locations; **Captain** for the rider/driver.
- **Currency & units:** Always format Indian Rupees with `₹` and no unnecessary decimals for whole fares (`₹45`, `₹128`), distances in `km` or `m`, and ETAs in `min` (`3 min away`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Searchbar** → `@components/searchbar.html` — `searchbar-standard`, `searchbar-with-suggestions`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`

