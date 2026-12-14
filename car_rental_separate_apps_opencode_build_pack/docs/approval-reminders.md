# Approval reminders, escalation and digest

## Recipients

Approval notifications go to active tenant users whose role is owner/admin or
whose role grants `settings.manage`. This is resolved from the tenant's roles
collection.

## Hourly reminders

The scheduler runs an overdue-approval pass every hour.

- Uses the same SLA settings as the approvals inbox.
- Creates one in-app notification per item per recipient per day.
- Sends the same message by email when the recipient has an email address.
- Email includes an absolute link when `WEB_URL` is configured.
- Items older than twice their SLA use `approval.escalated` instead of
  `approval.overdue`.
- Escalations go to owner/admin/manager roles. If no manager-level approver is
  configured, the normal approver set is used so the escalation is not lost.
- Idempotency keys prevent duplicate reminders on repeated scheduler runs.
- Scheduler fan-out bypasses the interactive 30/minute notification limit but
  still records one idempotent notification per recipient.

Manual run:

```text
POST /api/v1/approvals/reminders/run
```

## Daily digest

The scheduler sends one digest per recipient per day while approvals are
pending.

It contains:

- Total waiting
- Total overdue
- Waiting count by type
- Link to the approvals inbox

Manual run:

```text
POST /api/v1/approvals/digest/run
```

## Notification records

Reminders and digests are stored in the existing notifications collection with
events:

- `approval.overdue`
- `approval.escalated`
- `approval.digest`

Email delivery depends on the configured email provider. In-app delivery works
without SMTP.

## Tests

- `src/common/approvals/approvals-reminders.spec.ts`
- `e2e/api-phase6-reminders.spec.ts`
- `e2e/ui-phase9.spec.ts` — decided approvals grouped by month
