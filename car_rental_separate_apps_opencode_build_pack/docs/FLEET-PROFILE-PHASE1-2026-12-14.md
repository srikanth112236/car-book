# Fleet profile — Phase 1 (tailor per business)

Date: 14 Dec 2026

Makes the 10 asset classes business-specific instead of globally visible.

## What changed

### Tenant fleet profile
- `CompanySettings.enabledAssetClasses` stores the classes a business runs.
  Empty = all classes (backwards compatible).
- Validated against the 10 known codes on save.
- `GET /settings` returns it; `PATCH /settings` updates it.

### Server enforcement
- `AssetClassRegistryService.list(companyId)` returns only enabled classes.
- `get()` still reads the full definition so existing data never breaks.
- `assertEnabled()` blocks creating/moving a vehicle into a disabled class.
- A branch may narrow the tenant list (`allowedAssetClasses`); a branch can
  never widen it.

### Onboarding
- Step 3 now asks “Which vehicles do you run?” with all 10 classes.
- `saas/onboarding-complete` persists `enabledAssetClasses` to Company Settings.
- At least one class is required.

### Settings
- Company Settings gains a **Fleet profile** card with class toggles and save.
- Empty selection = no restriction.

### Screens
- Asset Classes page and the vehicle form’s class dropdown use the filtered
  `/asset-classes` response (fallback keeps the current class visible when
  editing).
- Branch configuration’s allowed-class picker also uses the tenant-filtered list.
- Vehicle category dropdown now uses tenant `/vehicle-categories` filtered by
  the selected class instead of the old hardcoded list.
- Compliance Center now includes Auto/Three-wheeler in its class labels.

### Defaults for all 10 classes
- Inspection starter checklists added for `threeWheeler`, `tempo`, `trailer`
  and `equipment` (joining car, bike, bus, truck, JCB, crane).
- New `POST /compliance/templates/seed-defaults` creates the per-class document
  rule from the asset-class registry; Compliance Center adds **Add starter rules**.

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **74 suites / 311 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-fleet-profile` | **1/1** |
| `api-inspection-template` | **1/1** |
| API key rotation (known flake) | **3/3** when run alone; flaked once in the full suite and passed on retry |
| Full desktop Playwright | **154 executed — 153 passed, 1 known flake** |
| OpenAPI | regenerated, **629 paths** |

New tests:
- `asset-class-profile.spec.ts` — filtering, empty profile, disabled-class block.
- `api-fleet-profile.spec.ts` — save bike+car → classes filtered → bus vehicle 400 → restore.

## Result

- A bike + car business sees only Bike and Car in fleet, asset classes, vehicle
  creation and category choices; the API rejects other classes.
- An all-class business keeps all 10 and can seed checklists/rules for every
  class in one action.
- Changing the profile later is a Company Settings action, no code change.

## Not in this phase

- Per-class readiness dashboard and one-click seeding of rate cards/driver
  rules (Phase 2).
- Custom asset classes beyond the 10 (future phase).
