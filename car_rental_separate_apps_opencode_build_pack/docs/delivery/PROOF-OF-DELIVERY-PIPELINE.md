# Proof of Delivery Pipeline (Chunk 6.2)

Status: Chunk 6.2 implemented and verified (19 Dec 2026).

Scope: photo/signature upload for pickup/drop/RTO stages, GPS + timestamp watermark metadata, SHA-256 image hash + chained proof hash, audit-chain link, role-scoped reads (rider vs tenant admin), duplicate image hash detection, and storage cleanup (inline failure compensation + orphan sweep). Builds on the Chunk 5.8 `proofofdelivery` records and the existing `StorageProvider` private-media pipeline.

## 1. Components

- `src/delivery/proof/schemas/proof-media.schema.ts`: `ProofMedia` model mapped to manifest collection `proofmedia` (4 indexes; metadata/hashes only, never raw bytes).
- `src/delivery/proof/proof-media.rules.ts`: env resolution/clamps, base64/data-URL decode, extension/MIME/magic-byte validation (`assertMagicBytes`), SHA-256 image hash, GPS/timestamp watermark builder, canonical proof hash, stage/status pairing, orphan cutoff helper.
- `src/delivery/proof/delivery-proof.service.ts`: `DeliveryProofService` (`uploadProofMedia`, rider/admin list/get, `linkMediaToProof`, `cleanupOrphanedMedia`, `cleanupForAdmin`).
- `src/delivery/proof/delivery-proof.controller.ts`: `RiderProofController` (`rider/jobs`) and `DeliveryProofAdminController` (`admin/delivery`).
- `src/delivery/proof/delivery-proof.module.ts`: `DeliveryProofModule` (imports `UploadsModule` + `DeliveryIdempotencyModule` + `DeliveryJob`/`ProofMedia` models; exports `DeliveryProofService` and Mongoose models). Imported by `AppModule` and `DeliveryRiderFlowModule`.
- `src/delivery/rider-flow/rider-job-flow.service.ts`: `createProofRecord` resolves the first referenced uploaded media hash before inserting `proofofdelivery`, sets `proofofdelivery.imageHash`, and links referenced proof media (`linkedProofId`, `linkedAt`). Legacy reference-only flows without uploaded media still work unchanged.
- `src/common/scheduler/maintenance-jobs.ts` + `scheduler.service.ts` + `queue.service.ts`: `delivery-proof-cleanup` maintenance job every 6h (in-process scheduler + BullMQ worker) calls `cleanupOrphanedMedia()`.

## 2. Data model (`proofmedia`)

| Field | Purpose |
|---|---|
| `mediaId` | Public id (`pmedia_...`), unique (`ux_proofmedia_media_id`) |
| `companyId`, `jobId`, `riderId`, `stage` (`pickup\|drop\|rto`), `kind` (`photo\|signature`) | Tenant/job/rider/stage ownership + media kind |
| `mimeType`, `sizeBytes`, `fileName` | Validated image metadata (JPEG/PNG/WebP only) |
| `fileRef`, `storageProvider` | Private storage reference (`private/<category>/<yyyy>/<mm>/<uuid>.<ext>`) + provider name |
| `imageHash` | SHA-256 of raw uploaded bytes; unique per tenant (`ux_proofmedia_company_image_hash`) for duplicate detection |
| `proofHash` | SHA-256 over canonical `{companyId, jobId, stage, kind, imageHash, watermarkedAt, capturedAt, geo, accuracyM, deviceId}` |
| `watermark`, `geo`, `accuracyM`, `deviceId` | GPS/timestamp watermark metadata |
| `capturedAt`, `clientCapturedAt`, `uploadedAt`, `uploadedBy` | Server-authoritative upload time + client capture time |
| `linkedProofId`, `linkedAt` | Set when referenced by a verified `proofofdelivery` record |
| `legalHold` | When true, never purged by orphan cleanup |
| `auditAction` | Audit-chain action linked on upload (`delivery.proof.media_uploaded`) |

Retention: proof media kept with legal-hold override; unlinked uploads are purged after the orphan TTL. Indexes: `ux_proofmedia_media_id`, `ix_proofmedia_company_job_stage_uploaded`, `ux_proofmedia_company_image_hash`, `ix_proofmedia_uploaded_at`.

## 3. Upload contract

`POST /api/v1/rider/jobs/{id}/proof/media` (201, riderBearer only, `Idempotency-Key` required, throttle 30/min, contract headers interceptor).

Request `ProofMediaUploadDto`:
- `stage`: `pickup | drop | rto`
- `kind`: `photo | signature`
- `fileName`: 4-160 chars; extension must match `mimeType`
- `mimeType`: `image/jpeg | image/png | image/webp`
- `dataBase64`: base64 bytes or `data:image/...;base64,...` (JSON body; decoded size limit `DELIVERY_PROOF_MAX_BYTES`, default 5 MiB)
- optional `capturedAt` (ISO; cannot be more than 5 min in the future; server timestamp always recorded too), `geo` (`lat`/`lng`), `accuracyM` (0-5000), `deviceId`, `note`

Validation/error codes:
- `400 PROOF_DATA_INVALID` / `PROOF_FILE_EMPTY` - bad or empty base64
- `400 PROOF_FILE_TOO_LARGE` - decoded bytes exceed `DELIVERY_PROOF_MAX_BYTES` (includes `maxBytes`, `sizeBytes`)
- `400 PROOF_MIME_UNSUPPORTED` / `PROOF_FILE_INVALID` - unsupported MIME or content/magic-byte mismatch
- `400 PROOF_FILE_NAME_INVALID` - unsafe/too long name or extension mismatch
- `400 PROOF_CAPTURED_AT_INVALID` / `PROOF_GEO_INVALID` - invalid timestamp/coordinates
- `403 PROOF_ACCESS_DENIED` - rider is not assigned to the job (or missing rider identity)
- `404 JOB_NOT_FOUND` - unknown job in the rider's tenant
- `409 ASSIGNMENT_LEASE_REVOKED` / `ASSIGNMENT_LEASE_EXPIRED` - lease no longer valid
- `409 PROOF_STAGE_NOT_ALLOWED` - stage/status pairing: pickup in `rider_assigned|en_route_pickup|arrived_pickup`, drop in `picked_up|in_transit|arrived_drop`, rto in `rto_in_progress`
- `409 PROOF_MEDIA_DUPLICATE` - image SHA-256 already used (tenant-wide)
- `503 PROOF_STORAGE_UNAVAILABLE` - storage write failed (fail-closed, nothing persisted)

Storage: photos under private `handover` category, signatures under private `signature` category, TTL argument 7 days (metadata governed by retention, URLs are short-lived signed URLs with `exp`, HMAC `token`, and `cid` company binding via the existing `/api/v1/media/private/...` controller). Bytes are never persisted in `proofmedia`, audit rows, or returned in responses.

## 4. Watermark + hashes

- `imageHash = sha256(rawBytes)` (hex, 64 chars).
- `watermark` is deterministic metadata: `text` = `WheelHouse | job=<id> | stage=<stage> | kind=<kind> | captured=<ISO> | server=<ISO> | geo=<lat,lng> (±<accuracy>m)|unavailable | sha256=<imageHash>`, plus structured `capturedAt`, `serverTimestamp`, `jobId`, `stage`, `kind`, `geo` (or null), `accuracyM` (or null), `deviceId`, `imageHash`, `source: 'delivery_proof_pipeline_v1'`.
- `proofHash = sha256(canonicalJson({companyId, jobId, stage, kind, imageHash, watermarkedAt, capturedAt, geo, accuracyM, deviceId}))`.
- When a pickup/drop/RTO verify references uploaded media (`photoIds`/`signatureId`), `proofofdelivery.imageHash` is populated from the referenced photo media hash and rows are linked with `linkedProofId`; the existing canonical `proofofdelivery.hash` is unchanged.

## 5. Duplicate image hash detection

- Pre-check: tenant-wide lookup by `(companyId, imageHash)` before any storage write; duplicate -> `409 PROOF_MEDIA_DUPLICATE` with `existingMediaId`, no second file stored, `riskFlags` gets `duplicate_proof_image` (`$addToSet`), audit `delivery.proof.duplicate_image` records job/stage/existing media/job with reason `DUPLICATE_PROOF_IMAGE_HASH`.
- Race safety: unique index `ux_proofmedia_company_image_hash`; an `E11000` on create deletes the just-written stored object, flags the risk and returns the same `409 PROOF_MEDIA_DUPLICATE`.

## 6. Audit link + role-scoped access

- Audit chain: upload writes `delivery.proof.media_uploaded` (`entity: 'proof.media'`, `entityId: mediaId`, `after` includes job/rider/stage/kind/imageHash/proofHash/capturedAt/uploadedAt/hasGeo/storageProvider/auditAction). Media row stores `auditAction`. Audit write failure is best-effort and never fails a stored upload.
- Rider reads (riderBearer, throttle 120/min):
  - `GET /api/v1/rider/jobs/{id}/proof/media` (paged newest-first)
  - `GET /api/v1/rider/jobs/{id}/proof/media/{mediaId}`
  - Access requires `job.companyId == rider.companyId` and `job.assignment.riderId == rider.riderId`; other riders get `403 PROOF_ACCESS_DENIED`; requesting a `mediaId` that belongs to another job under the rider's own job id returns `404 PROOF_MEDIA_NOT_FOUND`.
- Admin reads (`settings.manage`, staff bearer):
  - `GET /api/v1/admin/delivery/jobs/{id}/proof/media`
  - `GET /api/v1/admin/delivery/jobs/{id}/proof/media/{mediaId}`
  - Scoped by the staff user's `companyId`; another tenant's job returns `404 JOB_NOT_FOUND`, cross-job media id returns `404 PROOF_MEDIA_NOT_FOUND`.
- Public/customer access is not exposed through these routes; customer tracking keeps its existing safe proof summary derived from job fields, and private bytes remain behind signed URLs.

## 7. Storage cleanup

1. Inline compensation: if `proofmedia` create fails after a successful storage write (duplicate race or DB error), the stored object is deleted (`storage.deleteFile`) before rethrowing/returning 409. A storage-write failure itself leaves no metadata row.
2. Orphan sweep (`DeliveryProofService.cleanupOrphanedMedia`):
   - scans unlinked rows (`linkedProofId` missing/null/empty), `legalHold != true`, `uploadedAt <= now - orphanTtlHours`, capped at 500 rows per run, oldest first;
   - deletes the stored file then the row; if file deletion fails the row is kept (`failed` count) so the next sweep retries;
   - linked media and `legalHold` rows are never deleted; fresh uploads are untouched;
   - writes audit `delivery.proof.media_cleanup` with `scanned/deleted/filesDeleted/failed/orphanTtlHours/cutoff`;
   - `olderThanHours` override is clamped 1-720; invalid/NaN values fall back to env.
3. Admin endpoint: `POST /api/v1/admin/delivery/proof-media/cleanup` (200, `settings.manage`, required `Idempotency-Key`, body `ProofMediaCleanupDto { olderThanHours?: 1..720 }`, response `ProofMediaCleanupResultDto { scanned, deleted, filesDeleted, failed, generatedAt }`), tenant-scoped to the admin's company.
4. Scheduled maintenance job `delivery-proof-cleanup` every 6h via `SchedulerService.runDeliveryProofCleanup` (locked `delivery.proof_cleanup`) and mapped in `QueueService` for the BullMQ worker path.

## 8. Env

Added to `.env.example` / `ENV-CHECKLIST.md`:
- `DELIVERY_PROOF_MAX_BYTES` (default `5242880`, clamp 1024-7340032)
- `DELIVERY_PROOF_ORPHAN_TTL_HOURS` (default `24`, clamp 1-720)
- `DELIVERY_PROOF_URL_TTL_SEC` (default `900`, clamp 60-86400)

## 9. Contracts / schema

- OpenAPI: **103 routes / 90 paths / 125 schemas** (was 97/85/121; +6 routes, +5 paths, +4 schemas: `ProofMediaUploadDto`, `ProofMediaCleanupDto`, `ProofMediaDto`, `ProofMediaCleanupResultDto`); lint 84 required routes OK; frontend `delivery-api-types.ts` regenerated.
- Manifest: new collection `proofmedia` with 4 indexes -> **35 collections / 95 indexes / 130 ops** (was 34/91/125); `delivery-migrations.js plan` and `rollback-check` include the new collection/indexes; unchanged rollback pairing.
- `proofofdelivery` indexes unchanged; `imageHash` is now populated from uploaded media when referenced.

## 10. Verification (Chunk 6.2)

- `npx jest --runInBand src/delivery/proof/delivery-proof.spec.ts`: **1 suite / 10 tests passed**:
  - env clamps, base64/data-URL decoding, MIME/magic/extension/geo validation, deterministic watermark + proof hash, stage/status + orphan rules;
  - schema/indexes match manifest; controller decorators/permissions/status/idempotency; 6 manifest routes; `delivery-proof-cleanup` job registration; admin cleanup Idempotency-Key enforcement;
  - upload photo/signature success with watermark + hashes + audit link + signed URL + no raw bytes stored; audit failure best-effort;
  - duplicate image hash detected across jobs (no second storage write, risk flag, audit) + concurrent `E11000` cleanup + 409;
  - DB failure after storage write deletes stored object; no orphan;
  - invalid payloads rejected before storage; ownership/lease/stage/storage-outage errors;
  - role-scoped rider/admin reads, cross-job/cross-rider/cross-tenant denial, pagination;
  - proof record linking sets `proofofdelivery.imageHash` and `linkedProofId` (legacy flow unaffected);
  - orphan cleanup purges only old unlinked non-hold rows, preserves linked/legal-hold/fresh rows, retries failed storage deletes, tenant vs global scope, NaN TTL fallback, audit rows.
- Targeted related suites (`proof`, `rider-job-flow`, `delivery-contracts`, `delivery-index-manifest`, `maintenance-jobs`): **5 suites / 43 tests passed**.
- Full `npx jest --runInBand delivery`: **41 suites / 428 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 - **103 routes / 90 paths / 125 schemas**, lint 84 required routes OK, frontend delivery types regenerated; frontend `npx tsc --noEmit` exit 0.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **35 collections / 95 indexes / 130 ops**, rollback OK.
- Frontend `npx vitest run`: **46 files / 212 tests passed**; static quality gate: **3/3 green**.

## 11. Deferred / open items

- Pixel-burned watermark into image bytes is not performed; watermark is stored as deterministic metadata + hash chain (sufficient for audit/hash verification and keeps original evidence bytes intact).
- Public/customer `POST /public/marketplace/delivery/bookings/{id}/proof/verify` remains unimplemented in this chunk (customer proof upload/verify UI and handover public flow are later scope).
  - **Update (Chunk 6.8):** implemented as a non-consuming customer handover OTP check (`HandoverOtpService.verifyWithoutConsume`, tracking-token scoped) plus public cancel/rate actions; see `docs/delivery/PUBLIC-CUSTOMER-ACTIONS.md`. It does not capture proof media or change job status; the rider handover flow remains authoritative.
- Rider PWA upload UI wiring (capture/compression/upload of proof media) is not added in this backend-focused chunk; the API contract and types are ready in `delivery-api-types.ts`.
- Dispute evidence upload/linking and 360 inspection/e-sign reuse this pipeline in Chunks 6.3/6.7.
