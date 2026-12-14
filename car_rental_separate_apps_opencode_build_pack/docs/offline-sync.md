# Offline evidence, merge and background push

## Upload cancellation

Media uploads now accept an `AbortSignal` for both single-request and chunked
video uploads. While a pickup or return upload is active, the sticky action bar
shows **Cancel upload**.

Canceling:

- aborts the active XHR/fetch request;
- aborts an unfinished chunked upload session on the server;
- keeps already-uploaded file references;
- saves the remaining local media to the offline queue;
- tells the operator that the handover is saved on this device.

## Local draft storage

Handover drafts in IndexedDB no longer store photos or video as base64 strings.
Local `data:` and `blob:` URLs are converted to `Blob` objects before
`saveHandoverMedia` writes the draft. The dedicated video key also stores a
Blob, or a remote file reference when the video was already uploaded.

Legacy base64 drafts remain readable. They are converted to Blobs the next time
the draft is saved or queued.

## Merge policy

### Same device, repeated saves

`queueInspection` merges a newer save into the existing queue row:

- the newest readings win;
- checklist keys are combined;
- photo lists are de-duplicated by content hash;
- a new video replaces the previous queued video;
- differences are listed on the queue card so the operator can review them.

### Server already has the handover waiting for approval

The sync worker compares the local readings, notes and checklist answers with
the submitted inspection.

- If values differ, the queue row is kept with a conflict message. The server
  record is not overwritten.
- If the server field is blank and the local record has a value, that blank
  field is filled from the queue.
- If values agree, extra photos and video are sent to
  `POST /inspections/:id/supplemental-evidence`.
- The merge only appends missing evidence or fills blank fields. It never
  overwrites a populated reading, note, checklist answer or approval state.
- The additive merge is recorded in the audit history with a merge hash.

Approved and legacy-approved records are never changed by automatic merge.

## Web Push worker

Production can send Web Push notifications to installed PWAs.

1. Generate keys:

   ```bash
   npm run push:keys
   ```

2. Set the keys in the backend environment:

   ```text
   WEB_PUSH_VAPID_PUBLIC_KEY=...
   WEB_PUSH_VAPID_PRIVATE_KEY=...
   WEB_PUSH_VAPID_SUBJECT=mailto:no-reply@example.com
   ```

3. Restart the backend. `GET /api/v1/push/config` reports whether Web Push is
   enabled.

### Subscriptions

Authenticated users subscribe from **Saved on this device → Device
notifications**. The browser creates a `PushSubscription` and the server stores
it in the `pushsubscriptions` collection, bound to the signed-in user and
company.

### Delivery path

When Redis/BullMQ is enabled, approval reminders and digests enqueue a
`web-push-user` job. The queue worker sends to every active subscription for
that user and disables endpoints that return HTTP 404 or 410.

Without Redis, the same delivery method runs inline. If VAPID keys are not
configured, in-app and email notifications still work and the device shows
"Server push not configured".

The service worker handles:

- `push` — posts the update to open clients, registers the inspection sync tag,
  and shows a notification;
- `notificationclick` — focuses an existing window or opens the deep link;
- `pushsubscriptionchange` — asks open clients to subscribe again;
- `sync` and `periodicsync` — ask open clients to flush the offline queue.

### Honest limitation

Web Push wakes the service worker and shows a notification. It does not upload
IndexedDB evidence by itself. Local evidence still needs an open browser with a
valid session to complete the upload. The queue remains intact until that
happens.

## Tests

- `src/shared/lib/offline-queue.test.ts` — Blob media, merge conflicts.
- `src/shared/lib/push-notifications.test.ts` — VAPID key conversion.
- `src/push/web-push.service.spec.ts` — subscription validation and pruning.
- `src/inspections/inspections-merge.spec.ts` — additive evidence merge.
- `e2e/api-offline-phase11.spec.ts` — push config and subscription validation.
