# 🚀 Future Platform Roadmap & Technical Specifications

This document contains detailed technical blueprints and specifications for upcoming platform updates deferred for future development sprints.

---

## 📱 1. Customer Authentication (Mobile & WhatsApp OTP)
* **Goal**: Enable seamless login for Indian users via 10-digit mobile number and one-time password (OTP).
* **Target Services**: MSG91 / Fast2SMS / AISENSY WhatsApp Business API.
* **Technical Flow**:
  1. `POST /api/v1/auth/send-otp`: Accept `{ phone: "+91XXXXXXXXXX" }`, generate 6-digit cryptographically secure OTP, store in Redis with 300s TTL.
  2. Send OTP via WhatsApp API / SMS Gateway.
  3. `POST /api/v1/auth/verify-otp`: Validate submitted OTP against Redis, auto-create customer account if new, issue JWT access + refresh tokens.

---

## 📄 2. Fleet Legal & Driver Verification (Parivahan / DigiLocker API)
* **Goal**: Automated verification of Commercial Yellow Board (T-Permit) vehicles and Driving Licenses.
* **Target Services**: Sarathi Parivahan API, Surepass / Karza / Sandbox API.
* **Technical Flow**:
  1. **Driver License Verification**: Input DL number & DOB -> Query Parivahan database -> Verify license validity, transport class authorization, and driver photo match.
  2. **Vehicle RC Verification**: Input vehicle registration number -> Verify Commercial T-Permit status, Pollution Under Control (PUC) expiry, and Fitness Certificate.

---

## 🛣️ 3. Fastag & Automated Toll Deduction Reconciliation
* **Goal**: Automatically fetch highway toll deductions during trips and auto-append them to customer final invoices.
* **Target Services**: NETC Fastag API / IDFC / ICICI Bank Fastag Enterprise Portal.
* **Technical Flow**:
  1. Vehicle starts booking trip.
  2. Webhook listener receives real-time toll transaction event (`vehicleRegistration`, `tollPlazaName`, `amount`, `timestamp`).
  3. Match timestamp against active trip schedule for the vehicle.
  4. Automatically log toll expense and update booking `pricingSnapshot.tollCharges` and `pricingSnapshot.total`.

---

## 📡 4. GPS & Telematics Live Tracking (OBD-II Integration)
* **Goal**: Real-time vehicle telematics, engine diagnostics, geofencing, and remote engine immobilization.
* **Target Services**: Teltonika, LocoNav, Fleetx OBD-II APIs.
* **Technical Flow**:
  1. Connect telematics devices via WebSocket / MQTT stream.
  2. Live GPS location stream updated on interactive customer and admin maps.
  3. **Remote Engine Immobilization**: Admin trigger `POST /api/v1/fleet/vehicles/:id/engine-kill` sends authenticated command to telematics unit (executes when vehicle speed drops below 5 km/h for safety).
  4. Over-speeding & Geofence alerts logged as notifications.

---

## 📋 5. Chauffeur Shift Handover (Mobile OCR Trip Sheet)
* **Goal**: Automate chauffeur trip start/stop kilometer logging using AI OCR meter reading.
* **Target Services**: Tesseract.js / Google Cloud Vision API.
* **Technical Flow**:
  1. Chauffeur opens Driver Duty Console on mobile web.
  2. Takes live camera photo of odometer & fuel gauge.
  3. OCR extracts current kilometer reading and fuel level automatically.
  4. Driver confirms reading -> Trip starts/ends -> Differential km auto-billed to customer.

---

## 🆔 6. Customer Portal Self-Drive KYC (Aadhaar & DL Verification)
* **Goal**: Instant automated identity verification prior to self-drive car key handover.
* **Target Services**: Aadhaar OKYC API / DigiLocker / Liveness Match SDK.
* **Technical Flow**:
  1. Customer uploads Aadhaar front/back and Driving License photo.
  2. Performs live facial selfie scan with randomized head movement (liveness check).
  3. System matches selfie against DL photo (confidence score > 85%).
  4. Automated Instant KYC Verification flag updated (`user.isKycVerified = true`).

---

## 💬 7. WhatsApp Trip Updates & Notifications
* **Goal**: Automated transactional WhatsApp messages sent to customers throughout their booking journey.
* **Target Services**: Interakt / AISENSY / Twilio WhatsApp API.
* **Triggers & Templates**:
  - **Booking Confirmation**: Booking details, vehicle image, package summary.
  - **Driver Assignment**: Driver name, photo, phone number link, car registration number.
  - **Live Tracking Link**: Instant tracking URL when driver starts trip.
  - **Digital Invoice**: PDF invoice dispatch upon trip completion.

---

## 💳 8. Flexible Security Deposit Pre-Authorization
* **Goal**: Automatic pre-authorization hold for security deposits on credit cards / UPI for self-drive rentals.
* **Target Services**: Razorpay Pre-Authorization / Stripe PaymentIntents Manual Capture.
* **Technical Flow**:
  1. At booking time, place a hold (e.g. ₹5,000) on customer credit card / UPI handle without debiting.
  2. Vehicle returned clean -> Trigger `POST /api/v1/payments/deposit/release`.
  3. System releases hold automatically after 48 hours if no new damage is reported.
