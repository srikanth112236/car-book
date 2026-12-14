# Compliance & safety gaps C1–C10 — status

Date: 20 Nov 2026

| ID | Sev | Status | What is now implemented | Remaining |
|---|---|---|---|---|
| C1 | P0 | Fixed | Car compliance is default-on. A branch can disable it only with an explicit `complianceOverrideReason`; otherwise dispatch remains blocked. | None. |
| C2 | P1 | Fixed | Branch/class `ComplianceTemplate` collection, required-doc overrides, alert windows, block-dispatch flag and Compliance Center UI. | None. |
| C3 | P1 | Fixed | Compliance document ledger retains versions, verifier identity, verification time and SHA-256 immutable hash. | None. |
| C4 | P1 | Partial | Renewal-task collection, generate-from-expiring API, owner/due date/escalation fields and Compliance Center UI. | Scheduled automatic generation and assignment by owner. |
| C5 | P1 | Fixed | Configurable driver qualification matrix per company/branch/class with licence patterns, badge and certification rules; cached for synchronous dispatch checks. | None. |
| C6 | P1 | Partial | Inspection templates now support `assetClass` and required items; approved handover rejects missing required items. | Inspection-template administration UI and seeded class defaults. |
| C7 | P1 | Partial | Incident SLA/minutes/due-at, breach display, escalation endpoint/UI and tow-vendor dispatch endpoint/UI. | Automated breach notification/escalation job. |
| C8 | P2 | Fixed | Insurance claim lifecycle: filed → survey → approved → settled/closed/rejected, surveyor, amounts, settlement ref, documents and UI. | None. |
| C9 | P2 | External pending | Adapter boundary only. | VAHAN/IRP/e-way/AIS-140 credentials, signing and retries. |
| C10 | P2 | Fixed | Auditor pack export per branch with vehicles, compliance state, templates, documents, renewal tasks and SHA-256 audit hash; UI download. | None. |

## Summary

- Fixed: **C1, C2, C3, C5, C8, C10**
- Partial: **C4, C6, C7**
- External: **C9**

## Verification

- Backend build: green.
- Backend tests: **20 suites / 90 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.

No regulator API, live Azure Blob retention evidence or external legal sign-off was claimed.
