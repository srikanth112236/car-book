# CodeRabbit End-to-End Test & Review Plan — Car Booking App

_Repo: `car-booking` (NestJS backend + React/Vite frontend) · Tool: CodeRabbit CLI 0.9.9 + skills_
_Status when written: CodeRabbit **not logged in** yet; **684 dirty/untracked files** in git — plan is slice-based for that reason._

## What "end-to-end" means here (3 layers — CodeRabbit alone is not e2e)

| Layer | Tool | What it proves |
|---|---|---|
| 1. Static review | `coderabbit review` (+ `coderabbit-review` skill) | Bugs, security, logic errors in the diff — before commit |
| 2. Runtime tests | `coderabbit verify` (hosted sandbox) | Changed code actually runs (newer feature — needs setup + credits, pilot first) |
| 3. Your existing tests | Jest + Vitest + Playwright (~35 e2e specs) | Real user flows: public site, customer, admin, superadmin |

---

## Phase 0 — Prerequisites (do once, ~30 min)

```powershell
# 0.1 Fresh terminal (PATH fix) + login + quota check
coderabbit --version          # expect 0.9.9
coderabbit doctor             # registry PATH is set; OpenCode terminal may need service restart
coderabbit auth login         # browser sign-in (EU account: --region eu)
coderabbit auth status
coderabbit usage              # NOTE your free quota (CLI free tier is rate-limited per hour — plan slices around it)
```

- [ ] 0.2 Create repo config: use OpenCode skill **`coderabbit-config`** → creates `.coderabbit.yaml` with:
  - path instructions: NestJS backend (tenant isolation must hold on every query), React frontend (no tokens in localStorage ideally, role guards)
  - ignore: `node_modules/`, `dist/`, `playwright-report/`, `*.html` audit reports, `*.log`, generated OpenAPI client
  - **Never** put secrets/keys in `.coderabbit.yaml` or commit `.env`
- [ ] 0.3 Slice strategy (critical): **never review all 684 files at once.** Review per directory with `--dir`, fix, then commit that slice. Suggested slice order:
  1. `car-rental-backend/src/auth` + `common/guards` (security first)
  2. `car-rental-backend/src/bookings`
  3. `car-rental-backend/src/fleet`
  4. `car-rental-backend/src/finance` + `payments`
  5. `car-rental-backend/src/crm`, `notifications`, rest of backend
  6. `car-rental-frontend/src/features/bookings`, `fleet`, `customer-portal`, `public`
- [ ] 0.4 Local env ready for Phase 3: backend `.env` (MongoDB URI, Redis optional, JWT secrets), seeded demo tenant (`demo@gmail.com` per README). Frontend builds on port **5174** for Playwright.

## Phase 1 — CodeRabbit static review, slice by slice

Run from repo root, per slice (before committing that slice):

```powershell
# Structured findings (best for OpenCode agent loop):
coderabbit review --agent --dir car_rental_separate_apps_opencode_build_pack/car-rental-backend/src/bookings --include-untracked

# Plain human-readable:
coderabbit review --dir car_rental_separate_apps_opencode_build_pack/car-rental-backend/src/fleet

# Gate: exit code 2 if major/critical found (use in scripts/CI later):
coderabbit review --agent --gate major --dir <slice-path>
```

Rules:
- Quota-aware: if you hit the hourly limit, switch to local skills **`code-review`** / **`code-review-and-quality`** for the next slice (no quota), come back to CodeRabbit after reset.
- Save findings: `coderabbit review findings` shows the last stored review per scope.
- Use `--deep` only for PR-level review at the end (full PR policy, costs more quota) — not per slice.
- Triage every finding: **critical/major = fix now**, minor = backlog list, trivial/info = ignore.

## Phase 2 — Fix loop per slice

1. Skill **`coderabbit-autofix`** — apply fixes for CodeRabbit findings (validate each fix, don't blind-apply).
2. Skill **`tdd`** — for non-trivial fixes, write/run a failing test first.
3. Re-review same slice fresh until gate passes:
   ```powershell
   coderabbit review --agent --gate major --fresh --dir <slice-path>
   ```
4. Commit the slice alone: `git add <slice>; git commit -m "fix(<area>): CodeRabbit review slice"`

## Phase 3 — Your existing test suites (the real e2e)

```powershell
cd car_rental_separate_apps_opencode_build_pack\car-rental-backend
npm test            # Jest unit/spec tests colocated in src/**/**/*.spec.ts

cd ..\car-rental-frontend
npm test            # Vitest unit tests
npm run test:e2e    # Playwright: builds + preview on :5174 automatically (playwright.config.ts)
npm run test:e2e:report
```

Playwright run order (don't run everything first — `workers:1, retries:1`, desktop+mobile projects, full suite is long):
1. **Smoke:** `e2e/api-smoke.spec.ts`, `e2e/ui-public.spec.ts`
2. **Per-role UI:** `ui-admin`, `ui-customer`, `ui-superadmin`, `ui-roles`, `ui-mobile-phase10`, `responsive`
3. **API groups:** `api-auth`, `api-tenant-isolation`, `api-branch-isolation`, `api-role-isolation`, `api-fleet-booking-phase3`, `api-reports-phase5`, `api-superadmin`
4. **Security/a11y:** `api-security-phase6`, `api-security-residuals`, `a11y-phase10`
5. Full suite last (nightly). Reports: `playwright-report/`, `test-results/results.json` → `e2e/generate-html-report.mjs` → `application-e2e-report.html`.

Use skills **`webapp-testing`** / **`playwright-cli`** for exploratory flows + screenshots.
Gate: skill **`verification-before-completion`** — no "passed" claim without showing actual test output.

## Phase 4 — CodeRabbit Verify (runtime, hosted) — pilot only

```powershell
coderabbit verify setup                                  # one-time: prepare sandbox environment
coderabbit verify --agent --dir <one-slice>              # pilot on ONE slice (e.g. bookings)
```

Needs connected repository + credits; unknown cost/time on this repo — evaluate the pilot result before any wider use. Optional layer, not a blocker for Phases 1–3.

## Phase 5 — Security e2e pass

- Skill **`coderabbit-secure`** — Deep Scan findings/secrets triage
- Skill **`security-and-hardening`** (OWASP, auth, secrets) on: auth/JWT, CORS, uploads, public lead endpoints (`PUBLIC_LEAD_API_KEY` / `VITE_PUBLIC_API_KEY` is shipped to the browser by design — confirm scope), tenant isolation
- Existing scripts: `npm run pen:cross-tenant`, `npm run verify:security-residuals` (backend)
- Full **`security-audit`** skill only on explicit request (expensive/slow at this repo size)

## Phase 6 — Manual/agent flow checklist (the actual end-to-end journeys)

- [ ] Public: Home → Fleet → vehicle detail `/fleet/:id` → quote/lead form → lead appears in CRM with `source` field
- [ ] Customer: login (demo) → book self-drive → chauffeur option → contract/e-sign → handover → invoice/payment view
- [ ] Staff (`/admin`): create booking via wizard → allocate vehicle/driver → finance invoice → reports reflect it
- [ ] Superadmin (`/superadmin`): tenant onboarding → SaaS plan/billing visible in admin console
- [ ] Cross-tenant: tenant A must never see tenant B data (covered by `api-tenant-isolation` — keep this green)

## Phase 7 — Definition of done / report

| Gate | Pass criteria |
|---|---|
| CodeRabbit | `--gate major` exits 0 on each reviewed slice |
| Backend | `npm test` green |
| Frontend | `npm test` (Vitest) green |
| E2e | Playwright smoke + per-role UI green; full suite green before release |
| Security | No critical findings open; secrets scan clean |
| Report | Findings fix/backlog table + Playwright HTML report saved |

**Suggested timeline:** Phase 0 ≈ 30 min · each Phase 1–2 slice ≈ 15–30 min (+ quota waits) · Phase 3 smoke ≈ 20 min, full ≈ hours · Phases 4–6 as needed.

**Start command (after `coderabbit auth login`):**
```powershell
coderabbit review --agent --dir car_rental_separate_apps_opencode_build_pack/car-rental-backend/src/auth --include-untracked
```
