# Release checklist

Do not call a build “released” until every item is checked.

## 1. Code freeze

- [ ] Working tree reviewed; unrelated changes separated.
- [ ] `npm run build` green in backend and frontend.
- [ ] Backend unit suite green.
- [ ] Frontend unit suite green.
- [ ] E2E/Playwright suite green on a disposable database.
- [ ] No secrets or `.env` files staged.

## 2. Release artifact

- [ ] Commit created with a descriptive message.
- [ ] Immutable image tag created (`car-rental-api:<date>-<sha>`).
- [ ] Git tag created and pushed.
- [ ] CHANGELOG/release notes updated.
- [ ] Migration/backfill scripts listed and idempotent.

## 3. Data safety

- [ ] Database backup/PITR verified.
- [ ] Blob/contract backup verified.
- [ ] Restore drill passed.
- [ ] Rollback image and previous config recorded.

## 4. Staging

- [ ] Azure staging deployment green.
- [ ] `/health` and `/health/ready` green.
- [ ] Login, booking, payment, invoice, tenant switch smoke passed.
- [ ] Webhook replay tested.
- [ ] Load smoke passed; capacity report attached.

## 5. Production cutover

- [ ] Change window announced.
- [ ] Front Door/WAF and DNS checked.
- [ ] Container revision deployed with health probes.
- [ ] Smoke checks green.
- [ ] Error rate/latency dashboards normal for 30 minutes.
- [ ] Rollback decision point documented.

## 6. Post-release

- [ ] SLO/alert review.
- [ ] Error budget and cost review.
- [ ] Customer/support communication.
- [ ] Postmortem if any incident.
- [ ] Tag marked as current production release.
