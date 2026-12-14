# Training Guide — Admin, Branch & Fleet Operations

**Version:** Phase 6 · 20 Nov 2026

This guide is for owners, branch managers, fleet managers, finance and support. Every screen is branch-scoped; always confirm the branch badge in the header before acting.

---

## 1. First login and workspace

1. Sign in with the owner credentials.
2. If prompted, choose the business/workspace.
3. Use the header branch selector:
   - **All branches** — owner/consolidated view.
   - specific branch — daily branch work.
4. Open **Profile** and verify MFA/security settings.
5. Open **Settings → Team & roles** to confirm staff branch assignments.

---

## 2. Dashboard and Owner Dashboard

### Dashboard
- Shows bookings, revenue, active rides, leads, follow-ups, fleet availability.
- Vehicle performance table includes revenue, operating expenses, asset cost, net profit and utilisation.

### Owner Dashboard
- Consolidated view across branches in your scope.
- Branch P&L table: revenue, operating cost, asset cost, net profit, margin, assets, utilisation.
- Asset class utilisation, compliance counts, fuel efficiency, maintenance total, GST total.
- Restricted staff see only their branch.

**Rule:** branch P&L rows should add up to the consolidated total. If they do not, raise a P2 incident.

---

## 3. Customers and leads

1. **CRM → Leads**: add/search leads, assign owners, move pipeline.
2. **CRM → Customers**: create customers with phone/email/KYC.
3. Customer documents and saved KYC are used during booking/handover.
4. Do not share customer exports outside approved recipients; exports mask PII.

---

## 4. Fleet setup

### Vehicle / asset
1. **Fleet → Vehicles → New vehicle**.
2. Choose asset class: car, bike, 3W, tempo, bus, truck, trailer, JCB, crane, equipment.
3. Fill the class-specific fields (seats, tonnage, lifting capacity, meter type).
4. Add compliance documents with expiry dates.
5. Add financials from the vehicle detail **Financials** tab:
   - owned: purchase price, residual value, useful life;
   - loan: EMI, tenor, finance start;
   - lease: monthly rent, start/end.
6. Save and verify the asset appears in the correct branch.

### Drivers / operators
1. **Fleet → Drivers → New driver**.
2. Add licence class/expiry, badge, medical, police verification.
3. Select **Qualified asset classes**.
4. Add JCB/crane operator certifications where applicable.
5. Set optional duty start/end for shift enforcement.
6. Save credentials securely; temporary passwords are shown once.

---

## 5. Pricing

### Packages
- **Bookings → Packages & plans**: legacy car packages by hours/km.
- Keep packages for car products; use rate cards for class-specific rules.

### Rate cards
1. **Fleet → Rate Cards → New rate card**.
2. Choose asset class and branch.
3. Add rules: hour, day, week, month, km, ton, lift, trip.
4. Set base rate, minimum units, included units, extra km/hour, driver batta, night halt, mobilisation.
5. Save. The booking wizard offers matching cards and packages.

**Rule:** server totals are authoritative. Never quote a manual total.

---

## 6. Bookings

1. **Bookings → New booking**.
2. Select customer.
3. Choose asset class and trip details.
4. Class-specific fields:
   - bus: passengers + manifest (Name, Phone per line);
   - truck: consignor, consignee, load type, tonnage;
   - JCB/crane/equipment: registered project site or free-text site;
   - trailer: container number.
5. Choose package or rate card, estimated km/hours.
6. **Calculate price** — server price must appear.
7. Continue to rewards/payment and review.
8. Confirm; if availability conflicts appear, review them before forcing.
9. Forced booking cannot bypass compliance/operator qualification or a vehicle block.

### Dispatch
- **Bookings → Dispatch**: assign vehicle/driver.
- Driver must be eligible for the asset class.
- Check live availability and shift windows.

### Handover
- **Bookings → Handover & Inspection**: capture fuel, odometer, photos/video, damage.
- Complete inspection before releasing the vehicle.

---

## 7. Availability and blocks

- **Fleet → Vehicles → [vehicle] → Availability**.
- Block types: manual hold, maintenance, reserved/hold, breakdown.
- Blocks are included in live availability and booking checks.
- Remove a block only when the asset is genuinely available.
- Work orders and incidents create blocks automatically; completing/resolving releases them.

---

## 8. Fleet Operations

**Fleet → Fleet Operations** tabs:

### Overview
- Open work orders, due plans, open incidents, fitted tyres, 30-day fuel.

### Work Orders
- Create with title, type, vendor, cost, downtime start/end.
- Complete with final cost; cost posts to the expense ledger.
- Link a work order to a preventive plan to advance its next due values.

### Preventive Plans (vehicle detail)
- Interval by km, engine hours and/or days.
- Mark serviced to reset last-service values.
- Due plans appear on the overview.

### Fuel
- Add date, litres, amount, odometer, station, receipt, full-tank flag.
- Efficiency = distance ÷ litres between full fills.
- Fuel cost posts to expenses.

### Tyres
- Add serial, position, brand, size, tread, cost.
- Update status: Fitted, Spare, Retired, Retread.
- Rotate positions from the tyre API/console.
- Tyre cost posts to expenses.

### Incidents
- Create ticket with severity, description, location, vendor, estimated cost, downtime end.
- Resolving releases downtime and posts cost.
- Escalate critical/high incidents immediately.

### Vendors and Parts
- Maintain workshop/parts/fuel/towing vendors.
- Track stock quantity, reorder level and unit cost.
- Low-stock parts are highlighted.

---

## 9. Reports

**Reports** cards:
- Bookings, Revenue, Leads, Lead conversion, Fleet utilisation.
- Asset P&L, Branch P&L.
- Compliance expiry.
- Fuel efficiency.
- Maintenance cost.
- Asset class utilisation.
- Driver performance, Customers, Rewards, Referrals, GST summary.
- **Asset & Operator 360** for one asset/operator.

### Exports
- Confirm branch selector first.
- Export CSV; phone/email/Aadhaar/PAN/bank/licence/GSTIN are masked.
- The file is capped at 5,000 rows.
- Do not re-identify or redistribute masked data.

---

## 10. Finance

- **Finance → Operational Expenses**: log expenses by category.
- **Finance → Payments/Invoices**: reconcile bookings and collections.
- **Finance → Payroll/Payouts**: review driver/staff/vendor payouts.
- Work-order, fuel, tyre and incident costs are posted automatically.
- Review **Asset P&L** monthly; finance cost is based on the vehicle Financials tab.

---

## 11. Settings

- **Company**: identity, logo, GSTIN, tax rate, timezone, turnaround buffer.
- **Branches**: branch profile/status.
- **Team & roles**: assign roles and branches; least privilege.
- **Feature flags**: enable only approved modules.
- **Data export**: owner-only backup export; treat as sensitive.

---

## 12. Branch manager checklist

Daily:
- [ ] Dashboard/exceptions checked
- [ ] Due plans/work orders reviewed
- [ ] Open incidents addressed
- [ ] Compliance blocked assets followed up
- [ ] Dispatch assignments checked

Weekly:
- [ ] Branch P&L reviewed
- [ ] Fuel efficiency outliers reviewed
- [ ] Maintenance/tyre costs reviewed
- [ ] Team/branch access reviewed

Monthly:
- [ ] Asset P&L review
- [ ] Backup/restore evidence checked
- [ ] Index audit evidence checked
- [ ] Role/credential review

---

## 13. Do / Don't

**Do**
- Use the branch selector.
- Upload/renew compliance before dispatch.
- Set explicit downtime windows.
- Use server-calculated prices.
- Mask PII in exports.
- Raise an incident for cross-branch data.

**Don't**
- Grant `allBranches` to fix missing data.
- Force a booking around compliance.
- Share temporary passwords or export files.
- Disable Razorpay production checks.
- Edit the database directly during business hours.
