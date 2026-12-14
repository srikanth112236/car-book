# Admin & Branch Runbook — Car Rental / Fleet Platform

**Version:** Phase 6 · 20 Nov 2026  
**Applies to:** workspace owners, branch managers, fleet managers, finance, support

---

## 1. Environment and startup

| Item | Value |
|---|---|
| Backend | `car-rental-backend` · port **4100** · base path `/api/v1` |
| Frontend | `car-rental-frontend` · Vite dev server |
| Database | MongoDB (`MONGODB_URI`) |
| Cache/queue | Redis (optional; app continues with a warning if unavailable) |

Start backend:

```bash
cd car-rental-backend
npm run build
npm run start:prod
```

Health checks:

```bash
curl http://localhost:4100/api/v1/health
curl http://localhost:4100/api/v1/health/ready
```

Expected: `status: ok`; `mongo: connected`; Redis may be `unavailable` in local/demo.

---

## 2. Branch context rules

- The header branch selector controls reads and writes.
- `All branches` is only for users with `allBranches`/owner scope.
- Branch-restricted staff must never receive another branch's:
  - bookings, customers, invoices, payments, expenses,
  - vehicles, drivers, maintenance/fuel/tyres/incidents,
  - reports, exports or media.
- If a user reports missing data, first verify the branch selector and their assigned branches under **Settings → Team & roles**.
- Do not “fix” access by granting `allBranches`; assign the correct branch instead.

---

## 3. Daily checks (10 minutes)

1. **Health** — `/health/ready` returns Mongo connected.
2. **Dashboard** — open Dashboard and Owner Dashboard.
3. **Fleet Operations → Overview**:
   - open work orders,
   - due preventive plans,
   - open incidents,
   - 30-day fuel spend.
4. **Compliance** — Reports → Compliance expiry:
   - blocked assets must not be dispatched,
   - expiring assets need renewal tasks.
5. **Bookings** — check pending/confirmed exceptions and dispatch board.
6. **Finance** — payments/invoices exceptions and pending expenses.
7. **Notifications** — unresolved support/tenant alerts.

Escalate a blocked asset or failed payment immediately. Do not force a booking to bypass compliance.

---

## 4. Weekly checks

- Review **Branch P&L** and **Asset P&L**.
- Review **Fuel efficiency** outliers (sudden km/l drop).
- Review **Maintenance cost** and open work orders.
- Review incident severity/SLA and repeated breakdowns.
- Review role/team changes and inactive users.
- Run the index audit:

```bash
cd car-rental-backend
npm run audit:indexes
```

Expected: all required indexes present; evidence JSON in `backups/`.

- Export only with `reports.export`; confirm PII masking on phone/email/IDs.

---

## 5. Monthly checks

- Run a backup/restore/rollback rehearsal:

```bash
cd car-rental-backend
npm run rehearse:backup-restore
```

- Verify the evidence JSON: source and scratch document counts match, then rollback verification matches.
- Run the load smoke:

```bash
LOAD_EMAIL=demo@gmail.com LOAD_PASSWORD='VedaOwner#2026!' \
LOAD_DURATION_SEC=10 LOAD_CONCURRENCY=8 \
npm run load:smoke
```

- Review security audit logs for:
  - role/permission changes,
  - branch scope changes,
  - tenant purge/export,
  - repeated failed logins.
- Rotate demo/staff credentials outside production; production must use a secrets manager.
- Review backup retention and off-site copies.

---

## 6. Backup and restore

### Backup

```bash
cd car-rental-backend
MONGODB_URI="mongodb+srv://..." BACKUP_DIR=./backups npm run backup:mongo
```

Requires MongoDB Database Tools (`mongodump`). Retention defaults to 30 archives.

### Restore (approved change window only)

```bash
mongorestore --uri "$MONGODB_URI" --gzip --archive=backups/<file>.archive.gz
```

### Rollback drill

The rehearsal script copies the live DB into a scratch DB, verifies counts/indexes, simulates a failed migration, drops the scratch DB, restores again, and verifies. It never writes to the source DB.

If a real rollback is needed:

1. Freeze writes / enter maintenance mode.
2. Take a fresh backup of the current state.
3. Restore the last known-good archive to a staging DB.
4. Verify counts, indexes, login and a sample booking.
5. Switch the app to the restored DB or restore in place.
6. Run health, index audit and a smoke booking.
7. Record the incident and evidence.

---

## 7. Security incident response

### Suspected cross-tenant/branch leak
1. Disable the affected user/session (`Settings → Team`, status inactive).
2. Preserve audit logs and request IDs.
3. Identify the endpoint and branch/company filters.
4. Reproduce with the security probes:

```bash
cd car-rental-frontend
npx playwright test e2e/api-security-phase6.spec.ts e2e/api-tenant-isolation.spec.ts e2e/api-branch-isolation.spec.ts
```

5. Patch, rebuild, rerun the full security suite, then re-enable access.

### Payment incident
- Never enable simulated Razorpay in production.
- Check webhook logs, payment status and reconciliation.
- Use idempotency keys; do not manually duplicate payments.

### Data loss/corruption
- Stop writes.
- Preserve logs.
- Restore from last known-good backup into staging first.
- Verify, then promote.
- Notify the owner/DPO per policy.

---

## 8. Compliance and dispatch

- Non-car classes are always enforced; car enforcement depends on `FLEET_ENFORCE_COMPLIANCE`.
- Missing/expired documents block dispatch. `force=true` cannot bypass compliance.
- Vehicle blocks (maintenance/incident/hold) block availability.
- Driver qualification is class-specific: MCWG, HMV/transport, bus badge, JCB/crane certifications.
- If an asset is blocked, upload/renew the document, then verify the compliance summary.

---

## 9. Reports and exports

- Use the branch selector before exporting.
- Reports show real operational rows; demo-seeded rows are excluded.
- Export CSV includes:
  - branch/date/status/search filters,
  - PII masking for phone, email, Aadhaar, PAN, bank/IFSC, licence and GSTIN,
  - formula-injection protection,
  - 5,000-row cap.
- Branch totals must equal the consolidated totals in Owner Dashboard/Branch P&L.
- If totals do not match, open an incident; do not manually adjust reports.

---

## 10. Maintenance and downtime

- Create a preventive plan by km, engine hours or calendar days.
- Create a work order with an explicit downtime window.
- Completing the work order releases downtime, posts cost to the expense ledger and advances the plan.
- Incidents create a breakdown block; resolving releases it and posts the cost.
- Do not leave open work orders/incidents indefinitely; use the Fleet Operations overview.

---

## 11. Support escalation

| Severity | Example | Action |
|---|---|---|
| P0 | Data leak, payment outage, DB down | Page owner/on-call; freeze access; preserve logs |
| P1 | Bookings failing, dispatch blocked | Acknowledge within 15 min; check health/DB/Redis |
| P2 | Report mismatch, export issue | Same business day; verify scope/filters |
| P3 | UI/cosmetic | Next maintenance window |

Include in every escalation:
- tenant `companyId`, branch ID,
- user email/role,
- endpoint and request ID,
- timestamp/timezone,
- screenshot or response body (redact PII).
