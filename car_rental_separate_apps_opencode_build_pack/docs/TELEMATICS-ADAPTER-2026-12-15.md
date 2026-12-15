# Telematics OEM/TLS/MQTT adapter and live immobilizer controls

Date: 15 Dec 2026

Implements the telematics follow-up: secure device adapters (mTLS inbound and
MQTT), encrypted device signing secrets, payload normalisation, signed live
immobilizer/restore command dispatch, device acknowledgement and safety
interlocks, plus the admin control history in the telematics console.

## Device credentials and payload normalisation

- Creating/rotating a telematics device now stores both the auth hash and an
  AES-256-GCM encrypted signing secret (`secretEnc`) used to sign outbound
  commands. Device list/update responses never return `secretHash`/`secretEnc`.
- Devices support a normalised SHA-256 client-certificate fingerprint
  (`tlsFingerprint`) for mTLS authentication.
- `normalizeTelematicsPayload` accepts flat OEM payloads, nested `position`/
  `gps`/`data` objects, batches of up to 200 positions and Unix-second or
  millisecond timestamps. Coordinates are range-checked, fuel is clamped,
  ignition accepts boolean/`acc`/numeric forms, and tokens/passwords are
  stripped from stored `raw`.
- `/telematics/device-ingest` authenticates with constant-time hash comparison
  and persists the normalised position.

## Inbound adapters

- **OEM TLS (mTLS):** when `TELEMATICS_TLS_CERT_FILE`,
  `TELEMATICS_TLS_KEY_FILE` and `TELEMATICS_TLS_CA_FILE` are configured, a
  dedicated TLS listener (`TELEMATICS_TLS_PORT`, default `9443`, TLS 1.2+,
  `requestCert` + `rejectUnauthorized`) accepts newline-delimited JSON
  telemetry. The client certificate's SHA-256 fingerprint must match an active
  device's `tlsFingerprint`; unrecognised certificates are rejected before
  parsing. Accepted payloads are normalised and persisted with `provider`
  `oem_tls`.
- **MQTT:** with `TELEMATICS_MQTT_URL` (`mqtts://` in production unless
  `TELEMATICS_MQTT_ALLOW_PLAIN=true`), the adapter connects using a bundled
  MQTT 3.1.1 codec (no new dependency), optional CA/client cert/key, username/
  password from URL or env, subscribes to `TELEMATICS_MQTT_TOPIC` (default
  `telematics/+/telemetry`), parses PUBLISH packets and ingests telemetry after
  device/token authentication. Reconnect uses capped exponential backoff,
  keepalive pings are sent, and secrets are never logged.
- Adapter readiness (enabled/connected/configured booleans, no credentials) is
  exposed through `GET /telematics/status`.

## Live immobilizer controls

`POST /vehicles/:id/immobilizer` now requires:

- `confirm`: exactly `IMMOBILIZE` or `RESTORE` matching the command;
- `reason`: 5-500 characters;
- an active linked telematics device;
- no other queued/sent command for the vehicle;
- for `immobilize`, the latest position must not report >5 km/h within the last
  10 minutes (moving-vehicle safety interlock).

The command is recorded then dispatched through `TelematicsAdapterService`:

- **webhook:** HTTPS POST to `device.metadata.commandUrl` or
  `TELEMATICS_COMMAND_WEBHOOK_URL` with a 7s timeout and HMAC-SHA256 signature.
- **oem_tls:** HTTPS POST to `device.metadata.commandUrl` or
  `TELEMATICS_OEM_COMMAND_URL` using mTLS files
  `TELEMATICS_MTLS_CERT_FILE`/`KEY_FILE`/`CA_FILE` (all required).
- **mqtt:** publish to `telematics/{deviceId}/command` on the connected adapter.
- **obd:** explicitly rejected as unsupported for direct immobilization.

Every command body carries `commandId`, `companyId`, `vehicleId`, `deviceId`,
`command`, `reason`, `requestedBy`, `issuedAt` and a random `nonce`, signed with
the device's decrypted secret. Optional `TELEMATICS_COMMAND_TOKEN` is sent as a
Bearer token. Commands move to `sent` with a provider reference, or `failed`
with the exact adapter error; the vehicle is never assumed immobilised until the
device acknowledges.

### Device acknowledgement

Public `POST /telematics/command-ack` accepts
`{ commandId, deviceId, token, status?: "acknowledged" | "failed", detail? }`.
The device token is verified against the stored hash and command ownership;
acknowledgement updates the command, resolves the related immobilizer alert and
writes an audit entry (`telematics.immobilizer.ack.*`). Already-acknowledged
commands are idempotent; failed/cancelled commands reject new acknowledgements.

`GET /telematics/commands` lists recent commands for the tenant (filterable by
`vehicleId`/`status`). The telematics page now prompts for a reason and typed
confirmation, reports delivery state, and shows remote engine control history.

## Verification

| Check | Result |
|---|---|
| Telematics adapter unit (`telematics-adapter.spec.ts`) | 9/9 |
| Backend full unit | **89 suites / 420 tests** |
| `api-telematics-adapters` | device masking/rotation, OEM ingest auth + normalisation, moving-vehicle block, confirmation/reason checks, command dispatch failure, ack auth, command list, adapter status |
| `ui-telematics` | telematics console renders positions, trackers and engine-control history |
| Frontend unit / typecheck / build / lint | 14 files / 50 tests, green (lint warnings only) |
| OpenAPI | regenerated, **694 paths** |
| Full desktop Playwright | **186 executed — 185 passed, 1 known `api-api-key-rotation` flake (passed on retry)** before telematics additions; focused `api-telematics-adapters` + `ui-telematics` **2/2** after |

## Caveats

- Live OEM/mTLS/MQTT delivery still requires owner-supplied certificates,
  broker URL/credentials and OEM command endpoints. Without them, commands are
  recorded as `failed` with a clear adapter error rather than appearing sent.
- Device acknowledgement relies on the tracker/OEM integration calling
  `/telematics/command-ack` (or the gateway doing so on its behalf).
- Inbound TLS/MQTT are disabled cleanly when required certificate files or the
  broker URL are absent.
