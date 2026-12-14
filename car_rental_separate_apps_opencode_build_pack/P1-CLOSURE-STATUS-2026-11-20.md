# P1 non-external closure status — 20 Nov 2026

| # | Item | Status | Implemented | Remaining |
|---|---|---|---|---|
| 8 | M12 customer success | Pending | Trial conversion/churn counts exist on dashboard. | Health score, churn reason capture, lifecycle campaigns. |
| 9 | M14 contract lifecycle | Pending | Renew/terminate, renewal history, SLA-credit field/UI. | Reminder job, linked invoices, automated SLA-credit calculation. |
| 10 | M15 webhook retry/history | Fixed | Outbox worker, retry/backoff, dead-letter, replay API/UI, delivery results. | None. |
| 11 | B11 multi-leg/relay | Pending | Single-leg live tracking link and telematics UI. | Relay/leg model, leg transitions, tracking per leg. |
| 12 | B12/C6 inspection templates | Partial | `assetClass` templates, required-item enforcement, default class templates and Compliance Center list/seed UI. | Full template editor and per-branch version publishing UI. |
| 13 | B15 no-show penalty | Fixed | Branch no-show % and fee, automatic penalty record, deposit forfeiture, Branch Config fields. | None. |
| 14 | B16 overbooking/waitlist | Fixed | Branch overbooking cap enforcement, waitlist API, automatic offer, convert-to-booking API/UI. | None. |
| 15 | B17 recurring series | Fixed | Series API, scheduler materialisation, conflict capture, Booking Automation UI. | None. |
| 16 | C4 renewal tasks | Partial | Generate API, owner/due/escalation fields, scheduled generation/escalation, Compliance Center UI. | Owner assignment form/UI. |
| 17 | C7 incident SLA | Fixed | SLA fields, breach display, escalation/tow APIs/UI, 15-minute breach escalation scheduler. | None. |
| 18 | SUB10 trial copy | Partial | Trial API config drives activation banner and backend order/verify/webhook. | Remaining legacy marketing copy. |
| 19 | SUB11 revenue snapshots | Fixed | Monthly `revenuesnapshots` ledger, period-over-period new/churned tenants, churn rate, scheduler/manual generation, SuperAdmin trend cards. | None code-side. |
| 20 | M8 DPDP operations | Pending | Consent/export/erasure request API. | Retention job, DSAR queue/SLA UI, DPO workflow. |
| 21 | S14 multi-currency/locale | Pending | INR + branch timezone. | Multi-currency, FX, locale formatting. |

## Summary

- Fixed: **M15, B15, B16, B17, C7, SUB11**
- Partial: **B12/C6, C4, SUB10**
- Pending: **M12, M14, B11, M8, S14**

## Verification

- Backend build: green.
- Backend tests: **23 suites / 96 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
