# Captain KYC — Complete Test Guide (API Sathi Sandbox)

This guide covers end-to-end testing of Captain KYC across `car-rental-backend`, `car-rental-captain`, and the **API Sathi** sandbox (`test_` API key, ₹0 per call).

---

## 1. Prerequisites & Environment

In `car-rental-backend/.env` (gitignored — **do not commit**):

```env
CAPTAIN_KYC_PROVIDER=live
APISATHI_BASE_URL=https://apisathi.in/gw/v1
APISATHI_API_KEY=test_<your-sandbox-key>
```

> **Note:** `CAPTAIN_KYC_PROVIDER=live` selects `ApiSathiVerificationProvider`. When `APISATHI_API_KEY` starts with `test_`, API Sathi routes every call to its free sandbox and returns deterministic sample data (no wallet deduction).

Start the backend and Captain app:

```powershell
# Terminal 1 — Backend
cd car-rental-backend
npm run start:dev

# Terminal 2 — Captain app
cd car-rental-captain
npm start
```

---

## 2. Automated Verification Commands

```powershell
# Backend KYC unit, DTO, wiring, and provider tests
cd car-rental-backend
npx jest src/captain-kyc/providers/api-sathi.provider.spec.ts src/captain-kyc/captain-kyc.wiring.spec.ts src/captain-kyc/captain-kyc.service.spec.ts src/captain-kyc/captain-kyc.dto.spec.ts --runInBand

# Captain app TypeScript check
cd car-rental-captain
npm run typecheck
```

---

## 3. Exact Expected Results in `TEST` Mode (`test_` Key)

Every endpoint below uses `POST https://apisathi.in/gw/v1/<slug>/` with header `X-API-Key: test_...` (trailing slash required; `Idempotency-Key` recommended; never send `X-Tenant-ID`).

### 3.1 Vehicle RC Verification (`vehicle-rc-v1`)
- **Request:** `{ "rc_number": "KA01AB1234" }`
- **Expected HTTP:** `200 OK`
- **Sample sandbox response (key fields):**
  - `verified`: `true`
  - `result_code`: `101`
  - `message`: `"Valid Authentication"`
  - `rc_number` / `reg_no`: `"RJ14CV0002"`
  - `owner_name`: `"SAMPLE OWNER"`
  - `status`: `"Active"`
  - `maker`: `"SAMPLE MAKER"`, `model`: `"SAMPLE MODEL"`
  - `fuel_type`: `"Diesel"`, `vehicle_category`: `"HGV"`, `is_commercial`: `true`
  - `fitness_upto`: `"14-01-2035"`, `insurance_upto`: `"14-01-2027"`, `pucc_upto`: `"16-10-2027"`
  - `mobile_number`: `null` (VAHAN never releases owner mobile)
- **Live cost (ex-GST):** `₹3.00 / call` (`result_code` `102`/`103`/`106` are charged; `502` is free).

### 3.2 Driving Licence Verification (`driving-license-v1`)
- **Request:** `{ "dl_number": "RJ1420110012345", "dob": "15/01/1990" }` (`dob` must be `DD/MM/YYYY`)
- **Expected HTTP:** `200 OK`
- **Sample sandbox response (key fields):**
  - `verified`: `true`
  - `dl_number`: `"RJ1420190001234"`
  - `name`: `"SUNIL VERMA"`
  - `dob`: `"1990-01-15"`
  - `dl_validity.non_transport`: `{ "from": "01-01-2020", "to": "01-01-2020" }`
  - `dl_validity.transport`: `{ "from": "NA", "to": "NA" }`
- **Live cost (ex-GST):** `₹1.56 / call` (`404 NOT_FOUND` is free).

### 3.3 Aadhaar DigiLocker — Start (`aadhaar-digilocker-init-v1`)
- **Request:** `{ "uid": "kwiqdo-smoke-001", "mobile": "9876543210" }` (at least one of `mobile` or `emailId` required; backend reads this automatically from the `Rider` record)
- **Expected HTTP:** `200 OK`
- **Sample sandbox response:**
  - `verified`: `true`
  - `transaction_id`: `"873585497344017339"` (numeric string)
  - `kyc_url`: `"https://digilocker.example/?token=..."`
  - `short_url`: `"https://smler.example/..."`
- **Live cost (ex-GST):** `₹1.00 / call` (billed per link issued).

### 3.4 Aadhaar DigiLocker — Fetch (`aadhaar-digilocker-fetch-v1`)
- **Request:** `{ "transaction_id": "873585497344017339" }`
- **Expected HTTP:** `200 OK`
- **Sample sandbox response:**
  - `verified`: `true`
  - `name`: `"RAHUL VERMA"`
  - `dob`: `"1990-04-12"`
  - `gender`: `"M"`
  - `status`: `"s"`
  - `masked_aadhaar`: `"XXXXXXXX1234"` (full Aadhaar is never returned)
  - `address`: `{ "house": "12", "street": "MG Road", "dist": "Jaipur", "state": "Rajasthan", "pc": "302001" }`
- **Live cost (ex-GST):** `₹1.17 / call` (incomplete/`DG1001–1003`/`400`/`404` are free).

### 3.5 Bank Account Penny-Drop (`bank-account-v1`)
- **Request:** `{ "account_number": "123456789012", "ifsc": "HDFC0001234" }`
- **Expected HTTP:** `200 OK`
- **Sample sandbox response:**
  - `verified`: `true`
  - `account_holder_name`: `"PRIYA NAIR"`
- **Live cost (ex-GST):** `₹2.34 / call`.
- **UPI note:** `upi-verification-v1` is still `coming soon` on API Sathi. `method: "upi"` throws `KYC_PROVIDER_OPERATION_UNSUPPORTED` on `ApiSathiVerificationProvider`.

### 3.6 Face Match (`face-match-v1`)
- **Request:** `{ "image1_base64": "<b64>", "image2_base64": "<b64>", "threshold": 50 }` (or `image1_url` / `image2_url`)
- **Expected HTTP:** `200 OK`
- **Sample sandbox response:**
  - `match`: `true`
  - `match_score`: `99.5`
  - `similarity`: `0.8002`
  - `confidence`: `"high"`
  - `threshold`: `50`
  - `image1` / `image2`: face bounding box & quality metadata
- **Live cost (ex-GST):** `₹4.00 / call` (`422` no face / `< 40 px` / unreadable is free).

### 3.7 Face Liveness (`face-liveness-v1`)
- **Request:** `{ "image_base64": "<b64>", "threshold": 50 }` (or `image_url`)
- **Expected HTTP:** `200 OK`
- **Sample sandbox response:**
  - `live`: `true`
  - `liveness_score`: `100`
  - `result`: `"live"`
  - `confidence`: `"high"`
  - `face_found`: `true`, `multiple_faces`: `false`
- **Live cost (ex-GST):** `₹5.00 / call` (`422` no face / `< 64 px` / unreadable is free).

---

## 4. End-to-End Captain App Test Walkthrough (`car-rental-captain/src/app/kyc.tsx`)

Sign in as a test Captain (with a valid `phone` on the `Rider` record for DigiLocker) and open the **KYC** screen.

| Step | Action | Expected Result (`test_` key) |
|---|---|---|
| **1A — DigiLocker** | Consent checked → **DigiLocker (Fastest)** → `Start DigiLocker Check` → `I've Completed DigiLocker` | Opens sandbox `digilocker.example` URL; completion records masked status. |
| **1B — Manual DL & RC** | Switch to **Manual DL & RC** → enter `DL Number`, `Date of Birth (DD/MM/YYYY)` (e.g. `15/01/1990`), `DL Holder Name`, `RC Number`, `RC Holder Name` → `Verify DL & RC` | Returns `200 OK`. Note: sandbox returns `SAMPLE OWNER` (RC) and `SUNIL VERMA` (DL), so name-match score may trigger `needs_review` — this is expected with fake sandbox names. |
| **2 — Payout Account** | Switch to **Bank Account** tab (not UPI) → enter `Account Holder Name` (e.g. `Priya Nair`), `Account Number`, `IFSC Code` → check consent → `Verify Payout Account` | Returns `200 OK`, marks `bankVerified: true`, masks account number. |
| **3 — Selfie Liveness** | Tap `Take Selfie & Verify` → grant camera permission → capture front photo | Calls `POST /api/v1/captain/kyc/verify-face` → pill turns green **`Verified`**, toast shows `Selfie verified (liveness 100%).`. Step 3 is currently optional and does not block `Go Online`. |
| **Negative — Missing Consent** | Uncheck consent checkbox and submit any step | Fails closed with `CONSENT_REQUIRED` (`403`). |
| **Negative — Missing DOB (live/API Sathi)** | Call `POST /api/v1/captain/kyc/verify-vehicle-dl` without `dlDob` | Provider returns `DL_DOB_REQUIRED` (`verified: false`). |
| **Negative — UPI on API Sathi** | Switch to **UPI ID** tab and submit | Returns `503 KYC_PROVIDER_UNAVAILABLE` (`KYC_PROVIDER_OPERATION_UNSUPPORTED`) until API Sathi launches `upi-verification-v1`. |

---

## 5. Direct Backend Curl / API Checks (Using Rider Bearer Token)

Replace `<RIDER_TOKEN>` with a valid Captain bearer token and `<API>` with your backend base URL (e.g. `http://localhost:3000/api/v1`).

```powershell
# 1. Status
curl.exe -H "Authorization: Bearer <RIDER_TOKEN>" "<API>/captain/kyc/status"

# 2. Manual DL + RC
curl.exe -X POST -H "Authorization: Bearer <RIDER_TOKEN>" -H "Content-Type: application/json" `
  -d '{"dlNumber":"RJ1420110012345","dlDob":"15/01/1990","dlHolderName":"Sunil Verma","rcNumber":"KA01AB1234","rcHolderName":"Sample Owner","consentGiven":true,"consentPurposes":["identity_vehicle_check"]}' `
  "<API>/captain/kyc/verify-vehicle-dl"

# 3. DigiLocker start
curl.exe -X POST -H "Authorization: Bearer <RIDER_TOKEN>" -H "Content-Type: application/json" `
  -d '{"action":"start","consentGiven":true,"consentPurposes":["identity_vehicle_check"]}' `
  "<API>/captain/kyc/digilocker/session"

# 4. Bank penny-drop
curl.exe -X POST -H "Authorization: Bearer <RIDER_TOKEN>" -H "Content-Type: application/json" `
  -d '{"method":"bank","accountHolderName":"Priya Nair","accountNumber":"123456789012","ifscCode":"HDFC0001234","consentGiven":true,"consentPurposes":["payout_bank_check"]}' `
  "<API>/captain/kyc/verify-bank"

# 5. Face liveness (1x1 sample PNG in sandbox)
curl.exe -X POST -H "Authorization: Bearer <RIDER_TOKEN>" -H "Content-Type: application/json" `
  -d '{"selfieBase64":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=","checkLiveness":true,"consentGiven":true,"consentPurposes":["identity_vehicle_check"]}' `
  "<API>/captain/kyc/verify-face"
```

---

## 6. Switching from `TEST` to `LIVE` (Production Checklist)

1. (Optional) Add your GSTIN at `https://apisathi.in/settings/` **before** your first wallet recharge for B2B GST input credit.
2. Recharge wallet at `https://apisathi.in/wallet/` (`₹500` min + 18% GST). Permanent discounts apply on single recharges before GST (`₹2,000 → 2%`, `₹5,000 → 4%`, `₹10,000 → 8%`).
3. Create a **`live`** API key at `https://apisathi.in/keys/` and restrict **Allowed IPs** to your backend server's public IP.
4. Set `APISATHI_API_KEY=live_<your-live-key>` and `CAPTAIN_KYC_PROVIDER=live` in production environment variables (never in client apps or git).
5. Confirm per-captain unit cost (ex-GST):
   - RC (`₹3.00`) + DL (`₹1.56`) + Face Match (`₹4.00`) = **`₹8.56`**
   - RC (`₹3.00`) + DL (`₹1.56`) + Aadhaar DigiLocker (`₹2.17`) = **`₹6.73`**
   - Add Bank penny-drop (`₹2.34`) or Face Liveness (`₹5.00`) as needed.
