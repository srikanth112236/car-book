---
name: WheelHouse Mobility
description: Warm editorial marketplace and fleet platform for booking vehicles from verified partners.
colors:
  paper: "#f7f4ee"
  surface: "#fffdf9"
  surface-muted: "#f4f0e8"
  surface-sunk: "#fbf9f4"
  ink: "#12201c"
  ink-soft: "#25332e"
  muted: "#5d6a65"
  faint: "#77807b"
  placeholder: "#9aa39f"
  emerald: "#0f5e4f"
  emerald-deep: "#0b4b40"
  emerald-tint: "#e7f1ed"
  emerald-line: "#d7e6e0"
  border: "#e5dfd3"
  border-strong: "#e2dcd0"
  amber: "#c78d36"
  amber-ink: "#7a4c08"
  amber-tint: "#fff3dc"
  amber-line: "#ecd2a5"
  danger: "#b05656"
  danger-tint: "#fbe9e9"
  info: "#23607a"
  info-tint: "#eef6fa"
  hero-start: "#0a241f"
  hero-mid: "#10342d"
  hero-end: "#0c2936"
typography:
  display:
    fontFamily: "Syne, ui-sans-serif, system-ui, sans-serif"
    fontWeight: 700
    lineHeight: "1.06"
    letterSpacing: "-0.03em"
  headline:
    fontFamily: "Syne, ui-sans-serif, system-ui, sans-serif"
    fontWeight: 700
    fontSize: "1.5rem"
    lineHeight: "1.15"
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Syne, ui-sans-serif, system-ui, sans-serif"
    fontWeight: 700
    fontSize: "1.125rem"
    lineHeight: "1.25"
  body:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontWeight: 400
    fontSize: "0.875rem"
    lineHeight: "1.6"
  label:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontWeight: 700
    fontSize: "0.625rem"
    lineHeight: "1.2"
    letterSpacing: "0.14em"
rounded:
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "22px"
  "2xl": "24px"
  "3xl": "26px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  "2xl": "24px"
  "3xl": "32px"
components:
  button-primary:
    backgroundColor: "{colors.emerald}"
    textColor: "#ffffff"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "12px 16px"
  button-primary-hover:
    backgroundColor: "{colors.emerald-deep}"
    textColor: "#ffffff"
  button-ink:
    backgroundColor: "{colors.ink}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    padding: "10px 16px"
  button-chip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-soft}"
    rounded: "{rounded.pill}"
    padding: "7px 12px"
  button-chip-active:
    backgroundColor: "{colors.emerald}"
    textColor: "#ffffff"
  card-listing:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    padding: "0"
  input-field:
    backgroundColor: "#ffffff"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "10px 14px"
  panel-surface:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.2xl}"
    padding: "20px"
---

# Design System: WheelHouse Mobility

## Overview

**Creative North Star: "Warm Editorial Marketplace"**

The public marketplace reads like a well-set travel-and-motoring supplement that happens to be a working booking tool: deep forest-green hero panels with concentric ring geometry, warm paper backgrounds, cream cards, sharp emerald actions and a confident Syne display face. Density is moderate on browse surfaces and calmer on the listing detail page, where a sticky booking rail carries the single primary action.

The interior admin/vendor consoles use the same product truth but lean on dense, neutral slate surfaces for operational tables and forms. Marketplace-specific tokens below govern the public surface; admin consoles may keep their existing neutral Tailwind palette.

**Key Characteristics:**
- Warm paper canvas with cream surface cards and hairline warm borders.
- One saturated brand green (`#0f5e4f`) for actions, active states and trust marks; amber only for ratings and instant-book badges; red only for errors and blocked dates.
- Syne for headings, prices and big numerals; Inter-style system sans for body and labels.
- Rounded, softly elevated cards and pill controls; no hard shadows or neon gradients.
- Lucide line icons everywhere in marketplace chrome; emoji only as legacy content inside long-form copy.

## Colors

A restrained warm-neutral palette anchored by deep emerald, with semantic warm tints for amber, danger and info states.

### Primary
- **Deep Emerald** (`#0f5e4f`): primary buttons ("Get price", "Book now", "Filters"), active chips, links, focus rings, trust badges, price highlights on hover.
- **Emerald Deep** (`#0b4b40`): hover/pressed state of primary actions and quote totals emphasis.
- **Emerald Tint** (`#e7f1ed`): selected tint backgrounds, avatar circles, available calendar cells, active tab count badges.

### Secondary
- **Warm Amber** (`#c78d36` / text `#7a4c08`, tint `#fff3dc`, line `#ecd2a5`): star ratings, instant-book badges, trust callouts that need caution without alarm.

### Neutral
- **Warm Paper** (`#f7f4ee`): page canvas behind marketplace content.
- **Cream Surface** (`#fffdf9`): cards, panels, search shell, sheets.
- **Muted Surface** (`#f4f0e8`): segmented-control tracks, icon tiles, inactive pills.
- **Sunk Surface** (`#fbf9f4`): quote breakdowns, good-to-know tiles, inset blocks.
- **Ink** (`#12201c`): headings and primary values; **Ink Soft** (`#25332e`) for secondary body; **Muted** (`#5d6a65`); **Faint** (`#77807b`); **Placeholder** (`#9aa39f`).
- **Warm Border** (`#e5dfd3` / `#e2dcd0`): card outlines, dividers, input borders.

### Named Rules
**The One Green Rule.** Emerald is the only action color. Amber, red and blue appear only as status or trust semantics, never as decorative accents.

## Typography

**Display Font:** Syne (fallback `ui-sans-serif, system-ui, sans-serif`), utility class `.mk-display`
**Body Font:** Inter / system UI sans (inherited from the public shell)
**Label Font:** same as body, bold uppercase with 0.12–0.16em tracking

**Character:** Syne's squared, wide-set letterforms give headings and prices editorial presence; body copy stays quiet and neutral so data and actions lead.

### Hierarchy
- **Display** (700, 2.15–3rem hero, 2–2.6rem detail title, 1.06–1.08 line-height, -0.03em tracking): hero headline, listing title, quote totals, big stat numerals.
- **Headline** (700, 1.25–1.5rem, tight): section titles ("Browse by segment", "Similar vehicles", "What's included").
- **Title** (700, 0.9–1rem): card titles, booking panel heading.
- **Body** (400–500, 0.75–0.9rem, relaxed line-height): descriptions, terms, helper text.
- **Label** (700, 0.625rem, uppercase, 0.12–0.16em tracking): section eyebrows, card meta labels, stat captions.

## Layout

- Marketplace content sits in a centered `max-w-7xl` container with 16px gutters on mobile and 32px on `md+`, top padding clearing the fixed public header.
- Browse page order: hero panel → overlapping search shell (mode + query + Filters toggle + quick chips) → collapsed/expanded detail filter panel → active-filter tray → segment tab showcase (unfiltered) → results header with List/Area-map toggle and sort chips → listing grid (`1 / 2 / 3` columns) or map + list split.
- Listing detail: two-column at `lg+` (`minmax(0,1.55fr) minmax(340px,1fr)`) with the booking rail sticky at `top-24`; mobile uses a fixed bottom price bar that opens a bottom sheet.
- Spacing rhythm is 4px based, most surfaces use 12/16/20/24px padding, 22–26px card radii.
- A compact fixed search/filter bar appears on scroll past the hero (hysteresis 80/220px) without duplicating inputs.

## Elevation & Depth

Tonal layering does most of the work: cream cards sit on warm paper with 1px warm borders. Depth appears as soft, low-opacity green-tinted shadows that grow on hover and for floating surfaces (search shell, sticky bars, modals). Primary buttons carry a compact emerald shadow.

### Shadow Vocabulary
- **Card rest** (`box-shadow: 0 1px 2px rgba(18,32,28,0.04)`): listing cards at rest.
- **Card hover** (`box-shadow: 0 24px 48px -28px rgba(18,32,28,0.45)`): listing cards on hover/focus-within.
- **Floating shell** (`box-shadow: 0 28px 70px -36px rgba(18,32,28,0.45)`): overlapping search shell and sticky panel.
- **Primary action** (`box-shadow: 0 16px 30px -18px rgba(15,94,79,0.85)`): emerald CTA buttons.
- **Hero** (`box-shadow: 0 30px 70px -45px rgba(10,36,31,0.8)`): hero panel on paper.

## Shapes

Cards and panels use large radii (22px cards, 24–26px panels and sheets, 28px hero) with restrained 1px borders. Controls use 12px radius, chips and badges are fully rounded pills, icon tiles are 12–16px rounded squares. The hero and gallery use concentric circles and dotted grids as the recurring geometric motif.

## Components

**Listing card** — cream surface, 22px radius, 1px warm border; image/icon well in muted warm tone; category badge top-left, instant-book badge top-right, one-way pill bottom-right, hover-revealed "View details" pill bottom-left; title with emerald hover; location, seller avatar + rating, availability dot, spec chips and trust chips; footer with price (Syne-adjacent bold), rate mode + deposit line, and a Compare pill (`aria-pressed`).

**Search shell** — rounded 24px cream surface with backdrop blur overlapping the hero; segmented control (Find a vehicle / Where are you going?), combobox search, Filters toggle with active-count badge and rotating chevron; quick-filter chips that compound filters.

**Filter panel** — inset warm panel (`#f7f4ee`-ish) inside the search shell with eyebrow "Refine your search", grouped type chips, custom calendar popover, price histogram + range slider, ink "Apply price" / disabled "Price applied" button; hidden by default, auto-opened for deep links, dismissible via "Hide filters".

**Booking rail (detail)** — price summary card (From, deposit, min duration, cancellation) above the booking card with CalendarPopover, one-way switch + drop-off input, emerald "Get price", quote breakdown in sunk surface, guest form with inline validation, ink confirm button, trust footer.

**Chips & segmented controls** — pill buttons (`Chip` with optional Lucide icon and `ariaLabel`), active state emerald fill with white text; segmented tracks in muted surface with white active thumb.

**Dialogs & sheets** — `BottomSheet` slides from bottom with drag-to-dismiss on mobile; `useModalFocus` traps focus and restores it; overlays use dark green-black scrim (`#0c1512` with opacity) and backdrop blur.

**Map** — Leaflet with OSM tiles inside a rounded cream container; custom emerald pill pins with white count bubbles; "Fit all" and summary header.

## Do's and Don'ts

- Do use `.mk-root` scoping and the warm hex tokens for any new marketplace UI.
- Do use Syne via `.mk-display` for headings, prices and big numbers; do not set body copy in Syne.
- Do use Lucide icons at 10–20px, `aria-hidden` when decorative, with an accessible label on icon-only controls.
- Do keep test-critical accessible names stable: `Filters`, `One-way`, `⚡ Instant book`, `Compare`, `Price applied`, `Pick dates`, `Done`, `Area map`, `List`, `All sellers`, `Filters`/`Book …`/`Compare vehicles`/`Seller profile`/`Image preview` dialog names.
- Do not use native `<select>` or `input[type=date]` in public marketplace UI.
- Do not introduce a second accent hue, gradient CTA (the legacy teal gradient was retired), emoji structural icon, or glassmorphism outside the existing hero/search-shell treatment.
- Do not animate layout-shifting properties on hover; use transform/shadow/colour transitions and respect `prefers-reduced-motion`.
