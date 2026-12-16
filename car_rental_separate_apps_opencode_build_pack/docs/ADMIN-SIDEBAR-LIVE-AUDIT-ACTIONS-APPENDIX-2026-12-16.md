# Admin Sidebar Action Audit — All 790 Action Groups (2026-12-16)

Generated from the live browser action pass over 91 admin routes. Repeated controls are grouped by normalized label; occurrence count is shown.

| # | Route | Action label | Occurs | Outcome | Regression / note |
|---:|---|---|---:|---|---|
| 1 | `/admin/dashboard` | Next Feature Spotlight | 1 | clicked | API POST:200 |
| 2 | `/admin/dashboard` | Upgrade Subscription → | 1 | clicked → /admin/saas-billing | API POST:200,POST:200 |
| 3 | `/admin/dashboard` | New booking | 1 | clicked → /admin/bookings/new | API POST:200 |
| 4 | `/admin/dashboard` | New lead | 1 | clicked → /admin/leads | API POST:200 |
| 5 | `/admin/dashboard` | (unnamed) | 1 | clicked | API POST:200 |
| 6 | `/admin/dashboard` | View All Contracts Hub → | 1 | clicked → /admin/contracts | API POST:200 |
| 7 | `/admin/command-center` | Refresh | 1 | clicked | API POST:200 |
| 8 | `/admin/command-center` | UNASSIGNED 50 No vehicle or driver yet | 1 | clicked | API POST:200 |
| 9 | `/admin/command-center` | AT RISK 50 Pickup soon or money unresolved | 1 | clicked | API POST:200 |
| 10 | `/admin/command-center` | OVERDUE RETURNS 28 Trip past its window | 1 | clicked | API POST:200 |
| 11 | `/admin/command-center` | PAYMENT PENDING 50 Outstanding balance | 1 | clicked | API POST:200 |
| 12 | `/admin/command-center` | DOCUMENTS EXPIRING 20 Next 30 days | 1 | clicked | API POST:200 |
| 13 | `/admin/command-center` | All (198) | 1 | clicked | API POST:200 |
| 14 | `/admin/command-center` | Unassigned (50) | 1 | clicked | API POST:200 |
| 15 | `/admin/command-center` | At risk (50) | 1 | clicked | API POST:200 |
| 16 | `/admin/command-center` | Overdue returns (28) | 1 | clicked | API POST:200 |
| 17 | `/admin/command-center` | Payment pending (50) | 1 | clicked | API POST:200 |
| 18 | `/admin/command-center` | Documents expiring (20) | 1 | clicked | API POST:200 |
| 19 | `/admin/command-center` | Timeline | 178 | clicked | modal opened; API POST:200 |
| 20 | `/admin/command-center` | Impact | 100 | clicked | modal opened; API POST:200 |
| 21 | `/admin/command-center` | Assign now | 50 | clicked → /admin/dispatch?bookingId=6b20fabda4d7c59cb064a92b | API POST:200 |
| 22 | `/admin/command-center` | Fix dispatch | 50 | clicked → /admin/dispatch?bookingId=6b20fabda4d7c59cb064a92b | API POST:200 |
| 23 | `/admin/command-center` | Start return | 28 | clicked → /admin/handover?bookingId=6aff23a6fd2eb1e7b6abad57 | API POST:200 |
| 24 | `/admin/command-center` | Collect payment | 50 | clicked → /admin/bookings/6b221f7f8977d1e1dc9f85d5 | API POST:200 |
| 25 | `/admin/command-center` | Open compliance | 21 | clicked → /admin/compliance | API POST:200 |
| 26 | `/admin/command-center` | Open dispatch board | 1 | clicked → /admin/dispatch | API POST:200 |
| 27 | `/admin/command-center` | Open handover queue | 1 | clicked → /admin/handover | API POST:200 |
| 28 | `/admin/approvals` | Explain Approvals inbox — how it works | 1 | clicked | modal opened; API POST:200 |
| 29 | `/admin/approvals` | Waiting (4) | 1 | clicked → /admin/approvals?page=1 | API POST:200 |
| 30 | `/admin/approvals` | Decided | 1 | clicked → /admin/approvals?status=decided&page=1 | API POST:200 |
| 31 | `/admin/approvals` | All | 1 | clicked → /admin/approvals?status=all&page=1 | API POST:200 |
| 32 | `/admin/approvals` | Overdue | 1 | clicked → /admin/approvals?overdue=true&page=1 | API POST:200 |
| 33 | `/admin/approvals` | All types | 1 | clicked → /admin/approvals?page=1 | API POST:200 |
| 34 | `/admin/approvals` | Handover | 1 | clicked → /admin/approvals?kind=handover&page=1 | API POST:200 |
| 35 | `/admin/approvals` | Customer documents | 1 | clicked → /admin/approvals?kind=kyc&page=1 | API POST:200 |
| 36 | `/admin/approvals` | Damage claim | 1 | clicked → /admin/approvals?kind=damage_claim&page=1 | API POST:200 |
| 37 | `/admin/approvals` | Refund | 1 | clicked → /admin/approvals?kind=refund&page=1 | API POST:200 |
| 38 | `/admin/approvals` | Credit note | 1 | clicked → /admin/approvals?kind=credit_note&page=1 | API POST:200 |
| 39 | `/admin/approvals` | Expense (4) | 1 | clicked → /admin/approvals?kind=expense&page=1 | API POST:200 |
| 40 | `/admin/approvals` | EXPENSE Overdue Waiting for approval E2E expense Demo Admin · 13/12/2026, 11:36:38 ₹1,234 | 4 | clicked → /admin/approvals?item=expense%3A6b1e35ee9b29d9ec98f80072 | API POST:200 |
| 41 | `/admin/offline-queue` | Explain Saved handovers — how this works | 1 | clicked | modal opened; API POST:200 |
| 42 | `/admin/offline-queue` | Sync all | 1 | disabled | disabled by current state |
| 43 | `/admin/offline-queue` | Enable notifications | 1 | clicked | API POST:200 |
| 44 | `/admin/leads` | New lead | 1 | clicked | modal opened; API POST:200 |
| 45 | `/admin/leads` | All statuses | 1 | clicked | API POST:200 |
| 46 | `/admin/leads` | All sources | 1 | clicked | API POST:200 |
| 47 | `/admin/leads` | All priorities | 1 | clicked | API POST:200 |
| 48 | `/admin/leads` | Anyone | 1 | clicked | API POST:200 |
| 49 | `/admin/leads` | All branches | 1 | clicked | API POST:200 |
| 50 | `/admin/leads` | Previous page | 1 | disabled | disabled by current state |
| 51 | `/admin/leads` | Next page | 1 | clicked | API POST:200 |
| 52 | `/admin/leads/assign` | ⚡ Auto-Distribute Unassigned Leads | 1 | clicked | modal opened; API POST:200 |
| 53 | `/admin/leads/assign` | Refresh | 1 | clicked | API POST:200 |
| 54 | `/admin/leads/assign` | All Leads 24 | 1 | clicked | API POST:200 |
| 55 | `/admin/leads/assign` | Unassigned | 1 | clicked | API POST:200 |
| 56 | `/admin/leads/assign` | New | 1 | clicked | API POST:200 |
| 57 | `/admin/leads/assign` | Contacted | 1 | clicked | API POST:200 |
| 58 | `/admin/leads/assign` | Qualified | 1 | clicked | API POST:200 |
| 59 | `/admin/leads/assign` | Quote Sent | 1 | clicked | API POST:200 |
| 60 | `/admin/leads/assign` | Negotiation | 1 | clicked | API POST:200 |
| 61 | `/admin/leads/assign` | Confirmed | 1 | clicked | API POST:200 |
| 62 | `/admin/leads/assign` | Lost | 1 | clicked | API POST:200 |
| 63 | `/admin/leads/assign` | Cancelled | 1 | clicked | API POST:200 |
| 64 | `/admin/leads/assign` | Select Visible (20) | 1 | clicked | API POST:200 |
| 65 | `/admin/leads/assign` | Select All On Page (24) | 1 | clicked | API POST:200 |
| 66 | `/admin/leads/assign` | Select Unassigned On Page | 1 | clicked | API POST:200 |
| 67 | `/admin/leads/assign` | Assign to... | 16 | clicked | API POST:200 |
| 68 | `/admin/leads/assign` | Suresh Sales Executive (sales1@gmail.com) | 4 | clicked | API POST:200 |
| 69 | `/admin/leads/assign` | Load More (+20) | 1 | clicked | API POST:200 |
| 70 | `/admin/leads/assign` | ← Previous 150 | 1 | disabled | disabled by current state |
| 71 | `/admin/leads/assign` | Next 150 → | 1 | disabled | disabled by current state |
| 72 | `/admin/leads/pipeline` | Move | 24 | clicked | API POST:200 |
| 73 | `/admin/customers` | + New customer | 1 | clicked | modal opened; API POST:200 |
| 74 | `/admin/customers` | View | 20 | clicked → /admin/customers/6aff266fc5c109909a394e1c | API POST:200 |
| 75 | `/admin/customers` | Edit | 20 | clicked | modal opened; API POST:200 |
| 76 | `/admin/customers` | Delete | 20 | clicked | modal opened; API POST:200 |
| 77 | `/admin/customers` | Previous page | 1 | disabled | disabled by current state |
| 78 | `/admin/customers` | Next page | 1 | clicked | API POST:200 |
| 79 | `/admin/customers/success` | Recompute now | 1 | clicked | API POST:200,POST:201 |
| 80 | `/admin/customers/success` | Lifecycle campaign | 1 | clicked | modal opened; API POST:200 |
| 81 | `/admin/customers/success` | Mark churned | 20 | clicked | modal opened; API POST:200 |
| 82 | `/admin/customers/success` | Previous | 1 | disabled | disabled by current state |
| 83 | `/admin/customers/success` | Next | 1 | clicked | API POST:200 |
| 84 | `/admin/followups` | All (16) | 1 | clicked | API POST:200 |
| 85 | `/admin/followups` | Overdue (16) | 1 | clicked | API POST:200 |
| 86 | `/admin/followups` | Due today (0) | 1 | clicked | API POST:200 |
| 87 | `/admin/followups` | Upcoming (0) | 1 | clicked | API POST:200 |
| 88 | `/admin/followups` | ✓ Record outcome | 16 | clicked | API POST:200 |
| 89 | `/admin/followups` | Reschedule | 16 | clicked | API POST:200 |
| 90 | `/admin/followups` | Cancel | 16 | clicked | native confirm; API POST:200 |
| 91 | `/admin/followups` | Open lead → | 16 | clicked → /admin/leads/6aff23a6fd2eb1e7b6abacea | API POST:200 |
| 92 | `/admin/bookings` | New booking | 1 | clicked → /admin/bookings/new | API POST:200 |
| 93 | `/admin/bookings` | All statuses | 1 | clicked | API POST:200 |
| 94 | `/admin/bookings` | Save view | 1 | disabled | disabled by current state |
| 95 | `/admin/bookings` | Previous page | 1 | disabled | disabled by current state |
| 96 | `/admin/bookings` | Next page | 1 | clicked | API POST:200 |
| 97 | `/admin/bookings/automation` | Add to waitlist | 1 | clicked | API POST:200 |
| 98 | `/admin/bookings/automation` | Create & materialise series | 1 | clicked | API POST:200 |
| 99 | `/admin/contracts` | Explain Digital contracts — how this page works | 1 | clicked | modal opened; API POST:200 |
| 100 | `/admin/contracts` | Search | 1 | clicked → /admin/contracts?page=1 | API POST:200 |
| 101 | `/admin/contracts` | All (535) | 1 | clicked → /admin/contracts?page=1 | API POST:200 |
| 102 | `/admin/contracts` | Fully signed (2) | 1 | clicked → /admin/contracts?status=signed&page=1 | API POST:200 |
| 103 | `/admin/contracts` | Needs signatures (533) | 1 | clicked → /admin/contracts?status=pending&page=1 | API POST:200 |
| 104 | `/admin/contracts` | Contract not generated BK-001330 · Srikanth Not started Car Car 18/12/2026 0 of 3 signed | 17 | clicked → /admin/contracts?contract=6b22600764be721ad38eed23 | API POST:200 |
| 105 | `/admin/contracts` | Contract not generated BK-001300 · Srikanth Not started Truck Truck 16/12/2026 0 of 2 signed | 4 | clicked → /admin/contracts?contract=6b225b7a64be721ad38eda74 | API POST:200 |
| 106 | `/admin/contracts` | Contract not generated BK-001296 · Srikanth Not started Bus Bus 16/12/2026 0 of 2 signed | 4 | clicked → /admin/contracts?contract=6b225b7964be721ad38eda37 | API POST:200 |
| 107 | `/admin/contracts` | Previous page | 1 | disabled | disabled by current state |
| 108 | `/admin/contracts` | Next page | 1 | clicked → /admin/contracts?page=2 | API POST:200 |
| 109 | `/admin/handover` | Explain Handover and inspection — how it works | 1 | clicked | modal opened; API POST:200 |
| 110 | `/admin/handover` | All handovers | 1 | clicked | API POST:200 |
| 111 | `/admin/handover` | Pickup pending | 1 | clicked | API POST:200 |
| 112 | `/admin/handover` | Return pending | 1 | clicked | API POST:200 |
| 113 | `/admin/handover` | Completed | 1 | clicked | API POST:200 |
| 114 | `/admin/handover` | Start pickup | 47 | clicked → /admin/handover/6b22600764be721ad38eed23 | API POST:200 |
| 115 | `/admin/handover` | View handover | 10 | clicked → /admin/handover/6b225c5764be721ad38edfbb | API POST:200 |
| 116 | `/admin/handover` | Continue return | 4 | clicked → /admin/handover/6b22057c3f6e386932af29c4 | API POST:200 |
| 117 | `/admin/ai-optimizer` | ⚡ Re-Run AI Analysis | 1 | clicked | API POST:200 |
| 118 | `/admin/ai-optimizer` | 🚀 Apply AI Batch Dispatch (46) | 1 | clicked | FIXED — relay parents excluded from proposals; regression spec passes; API POST:200,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400,PATCH:400; non2xx 400,400,400,400,400,400,400,400,400,400,400,400,400,400,400,400,400,400,400,400 |
| 119 | `/admin/ai-optimizer` | All Dispatchable (46) | 1 | clicked | FIXED — relay parents excluded from proposals; regression spec passes; API PATCH:400,POST:200; non2xx 400 |
| 120 | `/admin/ai-optimizer` | 🔴 Urgent (< 6h) (17) | 1 | clicked | API POST:200 |
| 121 | `/admin/ai-optimizer` | 📅 Today's Trips (8) | 1 | not_found_after_load | dynamic label changed before targeting |
| 122 | `/admin/ai-optimizer` | 🗓️ Advance Scheduled (18) | 1 | clicked | API POST:200 |
| 123 | `/admin/ai-optimizer` | ⚠️ Past Due (3) | 1 | clicked | API POST:200 |
| 124 | `/admin/ai-optimizer` | ⭐ (AI Recommended) Mohammad Arif · +91 98765 50003 | 46 | clicked | API POST:200 |
| 125 | `/admin/ai-optimizer` | ⭐ (AI Recommended) Fleet Vehicle · MH12CLASS7 | 46 | clicked | API POST:200 |
| 126 | `/admin/ai-optimizer` | ⚡ Dispatch Trip | 46 | clicked | FIXED — relay parents excluded from proposals; regression spec passes; API POST:200,PATCH:400; non2xx 400 |
| 127 | `/admin/contract-manager` | All Trips (50) | 1 | clicked | API POST:200 |
| 128 | `/admin/contract-manager` | Ready for Pre-Trip | 1 | clicked | API POST:200 |
| 129 | `/admin/contract-manager` | In Progress (Started) | 1 | clicked | API POST:200 |
| 130 | `/admin/contract-manager` | Completed | 1 | clicked | API POST:200 |
| 131 | `/admin/contract-manager` | 🔍 Inspect & Open Details → | 50 | clicked | API POST:200 |
| 132 | `/admin/quotes` | New quote | 1 | clicked → /admin/quotes/new | API POST:200 |
| 133 | `/admin/packages` | New plan | 1 | clicked | modal opened; API POST:200 |
| 134 | `/admin/packages` | Vehicle | 1 | clicked | API POST:200 |
| 135 | `/admin/packages` | Edit plan | 8 | clicked | modal opened; API POST:200 |
| 136 | `/admin/packages` | Delete | 8 | clicked | modal opened; API POST:200 |
| 137 | `/admin/calendar` | Day | 1 | clicked | API POST:200 |
| 138 | `/admin/calendar` | Week | 1 | clicked | API POST:200 |
| 139 | `/admin/calendar` | Month | 1 | clicked | API POST:200 |
| 140 | `/admin/calendar` | Previous period | 1 | clicked | API POST:200 |
| 141 | `/admin/calendar` | Today | 1 | clicked | API POST:200 |
| 142 | `/admin/calendar` | Next period | 1 | clicked | API POST:200 |
| 143 | `/admin/calendar` | All statuses | 1 | clicked | API POST:200 |
| 144 | `/admin/calendar` | Reset | 1 | clicked | API POST:200 |
| 145 | `/admin/availability` | Search & book | 1 | clicked | API POST:200 |
| 146 | `/admin/availability` | Timeline | 1 | clicked | API POST:200 |
| 147 | `/admin/availability` | Drivers | 1 | clicked | API POST:200 |
| 148 | `/admin/availability` | Vehicles | 1 | clicked | API POST:200 |
| 149 | `/admin/availability` | 16/12/2026 | 1 | clicked | modal opened; API POST:200 |
| 150 | `/admin/availability` | 5 PM | 1 | not_found_after_load | dynamic label changed before targeting |
| 151 | `/admin/availability` | :00 | 1 | clicked | API POST:200 |
| 152 | `/admin/availability` | Any category | 1 | clicked | API POST:200 |
| 153 | `/admin/availability` | With driver | 1 | clicked | API POST:200 |
| 154 | `/admin/availability` | Self-drive | 1 | clicked | API POST:200 |
| 155 | `/admin/availability` | 🔍 Search free fleet + drivers | 1 | clicked | API POST:200 |
| 156 | `/admin/allocations` | Backfill ledger | 1 | clicked | API POST:200 |
| 157 | `/admin/allocations` | Reconcile status | 1 | clicked | API POST:200 |
| 158 | `/admin/dispatch` | All Columns (140) | 1 | clicked | API POST:200 |
| 159 | `/admin/dispatch` | Active Pipeline (102) | 1 | clicked | API POST:200 |
| 160 | `/admin/dispatch` | Completed (38) | 1 | clicked | API POST:200 |
| 161 | `/admin/dispatch` | Assign | 140 | clicked | modal opened; API POST:200 |
| 162 | `/admin/dispatch` | ⚡ Ride ops | 140 | clicked | modal opened; API POST:200 |
| 163 | `/admin/dispatch` | Dossier ↗ | 140 | clicked | modal opened; API POST:200 |
| 164 | `/admin/relay` | Refresh | 1 | clicked | API POST:200 |
| 165 | `/admin/relay` | Add leg | 1 | clicked | API POST:200 |
| 166 | `/admin/relay` | Create relay journey | 1 | clicked | API POST:200 |
| 167 | `/admin/relay` | Add relay hub | 1 | disabled | disabled by current state |
| 168 | `/admin/drivers` | Explain Drivers — how this page works | 1 | clicked | modal opened; API POST:200 |
| 169 | `/admin/drivers` | + Add driver | 1 | clicked | modal opened; API POST:200 |
| 170 | `/admin/drivers` | All drivers | 1 | clicked | API POST:200 |
| 171 | `/admin/drivers` | Ramesh Kumar | 1 | clicked | API POST:200 |
| 172 | `/admin/drivers` | Open Ramesh Kumar's profile | 1 | clicked | API POST:200 |
| 173 | `/admin/drivers` | Edit Ramesh Kumar | 1 | clicked | modal opened; API POST:200 |
| 174 | `/admin/drivers` | Remove Ramesh Kumar | 1 | clicked | native confirm; API POST:200 |
| 175 | `/admin/drivers` | Suresh Reddy | 1 | clicked | API POST:200 |
| 176 | `/admin/drivers` | Open Suresh Reddy's profile | 1 | clicked | API POST:200 |
| 177 | `/admin/drivers` | Edit Suresh Reddy | 1 | clicked | modal opened; API POST:200 |
| 178 | `/admin/drivers` | Remove Suresh Reddy | 1 | clicked | native confirm; API POST:200 |
| 179 | `/admin/drivers` | Mohammad Arif | 1 | clicked | API POST:200 |
| 180 | `/admin/drivers` | Open Mohammad Arif's profile | 1 | clicked | API POST:200 |
| 181 | `/admin/drivers` | Edit Mohammad Arif | 1 | clicked | modal opened; API POST:200 |
| 182 | `/admin/drivers` | Remove Mohammad Arif | 1 | clicked | native confirm; API POST:200 |
| 183 | `/admin/drivers` | Venkat Rao | 1 | clicked | API POST:200 |
| 184 | `/admin/drivers` | Open Venkat Rao's profile | 1 | clicked | API POST:200 |
| 185 | `/admin/drivers` | Edit Venkat Rao | 1 | clicked | modal opened; API POST:200 |
| 186 | `/admin/drivers` | Remove Venkat Rao | 1 | clicked | native confirm; API POST:200 |
| 187 | `/admin/drivers` | Praveen Nair | 1 | clicked | API POST:200 |
| 188 | `/admin/drivers` | Open Praveen Nair's profile | 1 | clicked | API POST:200 |
| 189 | `/admin/drivers` | Edit Praveen Nair | 1 | clicked | modal opened; API POST:200 |
| 190 | `/admin/drivers` | Remove Praveen Nair | 1 | clicked | native confirm; API POST:200 |
| 191 | `/admin/drivers` | Anand Sharma | 1 | clicked | API POST:200 |
| 192 | `/admin/drivers` | Open Anand Sharma's profile | 1 | clicked | API POST:200 |
| 193 | `/admin/drivers` | Edit Anand Sharma | 1 | clicked | modal opened; API POST:200 |
| 194 | `/admin/drivers` | Remove Anand Sharma | 1 | clicked | native confirm; API POST:200 |
| 195 | `/admin/drivers` | Rajesh Varma | 1 | clicked | API POST:200 |
| 196 | `/admin/drivers` | Open Rajesh Varma's profile | 1 | clicked | API POST:200 |
| 197 | `/admin/drivers` | Edit Rajesh Varma | 1 | clicked | modal opened; API POST:200 |
| 198 | `/admin/drivers` | Remove Rajesh Varma | 1 | clicked | native confirm; API POST:200 |
| 199 | `/admin/drivers` | Vijay Krishna | 1 | clicked | API POST:200 |
| 200 | `/admin/drivers` | Open Vijay Krishna's profile | 1 | clicked | API POST:200 |
| 201 | `/admin/drivers` | Edit Vijay Krishna | 1 | clicked | modal opened; API POST:200 |
| 202 | `/admin/drivers` | Remove Vijay Krishna | 1 | clicked | native confirm; API POST:200 |
| 203 | `/admin/vehicles` | Explain Vehicles — how this page works | 1 | clicked | modal opened; API POST:200 |
| 204 | `/admin/vehicles` | + Add vehicle | 1 | clicked | modal opened; API POST:200 |
| 205 | `/admin/vehicles` | ALL VEHICLES 34 Everything in this branch | 1 | clicked | API POST:200 |
| 206 | `/admin/vehicles` | READY TO RENT 18 Free and bookable now | 1 | clicked | API POST:200 |
| 207 | `/admin/vehicles` | ON A TRIP 6 Out with a customer | 1 | clicked | API POST:200 |
| 208 | `/admin/vehicles` | IN THE WORKSHOP 0 Being serviced or repaired | 1 | clicked | API POST:200 |
| 209 | `/admin/vehicles` | HELD 3 Saved for an upcoming booking | 1 | clicked | API POST:200 |
| 210 | `/admin/vehicles` | All vehicles | 1 | clicked | API POST:200 |
| 211 | `/admin/vehicles` | Cards | 1 | clicked | API POST:200 |
| 212 | `/admin/vehicles` | Table | 1 | clicked | API POST:200 |
| 213 | `/admin/vehicles` | Open vehicle | 20 | clicked → /admin/vehicles/6aff401947592b04977cadf8 | API POST:200 |
| 214 | `/admin/vehicles` | Edit TS09P3-VOCHX | 20 | clicked | modal opened; API POST:200 |
| 215 | `/admin/vehicles` | Retire TS09P3-VOCHX | 20 | clicked | modal opened; API POST:200 |
| 216 | `/admin/vehicles` | Previous page | 1 | disabled | disabled by current state |
| 217 | `/admin/vehicles` | Next page | 1 | clicked | API POST:200 |
| 218 | `/admin/asset-classes` | Explain Asset classes — what they are | 1 | clicked | modal opened; API POST:200 |
| 219 | `/admin/categories` | Explain Vehicle categories — how to use them | 1 | clicked | modal opened; API POST:200 |
| 220 | `/admin/categories` | Add category | 1 | clicked | modal opened; API POST:200 |
| 221 | `/admin/categories` | All Statuses | 1 | clicked | API POST:200 |
| 222 | `/admin/categories` | Edit Category | 11 | clicked | modal opened; API POST:200 |
| 223 | `/admin/categories` | Delete Category | 11 | clicked | modal opened; API POST:200 |
| 224 | `/admin/rate-cards` | Explain Rate cards — how pricing works | 1 | clicked | modal opened; API POST:200 |
| 225 | `/admin/rate-cards` | New rate card | 1 | clicked | modal opened; API POST:200 |
| 226 | `/admin/rate-cards` | Edit | 23 | clicked | modal opened; API POST:200 |
| 227 | `/admin/rate-cards` | Delete | 23 | clicked | native confirm; API POST:200 |
| 228 | `/admin/project-sites` | Explain Project sites — what they are | 1 | clicked | modal opened; API POST:200 |
| 229 | `/admin/project-sites` | Add project site | 1 | clicked | modal opened; API POST:200 |
| 230 | `/admin/fleet-ops` | Explain Fleet operations — what each tab is for | 1 | clicked | modal opened; API POST:200 |
| 231 | `/admin/fleet-ops` | Overview | 1 | clicked | API POST:200 |
| 232 | `/admin/fleet-ops` | Repairs & service | 1 | clicked | API POST:200 |
| 233 | `/admin/fleet-ops` | Fuel | 1 | clicked | API POST:200 |
| 234 | `/admin/fleet-ops` | Tyres | 1 | clicked | API POST:200 |
| 235 | `/admin/fleet-ops` | Breakdowns | 1 | clicked | API POST:200 |
| 236 | `/admin/fleet-ops` | Suppliers | 1 | clicked | API POST:200 |
| 237 | `/admin/fleet-ops` | Spare parts | 1 | clicked | API POST:200 |
| 238 | `/admin/fleet-ops` | Purchase orders | 1 | clicked | API POST:200 |
| 239 | `/admin/fleet-ops` | Who is using what | 1 | clicked | API POST:200 |
| 240 | `/admin/telematics` | Explain Trackers and live operations — what this page does | 1 | clicked | modal opened; API POST:200 |
| 241 | `/admin/telematics` | Refresh | 1 | clicked | API POST:200 |
| 242 | `/admin/telematics` | I have seen this | 32 | clicked | API POST:200 |
| 243 | `/admin/telematics` | Mark as handled | 32 | not_found_after_load | dynamic label changed before targeting |
| 244 | `/admin/telematics` | Which vehicle? | 2 | clicked | API POST:200 |
| 245 | `/admin/telematics` | Company link | 1 | clicked | API POST:200 |
| 246 | `/admin/telematics` | Add tracker | 1 | clicked | API POST:200 |
| 247 | `/admin/telematics` | Add area | 1 | clicked | API POST:200 |
| 248 | `/admin/telematics` | Save limits | 1 | clicked | API POST:200,PATCH:200 |
| 249 | `/admin/telematics` | Show route | 1 | clicked | API POST:200 |
| 250 | `/admin/compliance` | Explain Paperwork and safety — how this page works | 1 | clicked | modal opened; API POST:200 |
| 251 | `/admin/compliance` | Download proof pack | 1 | clicked | API POST:200 |
| 252 | `/admin/compliance` | Cars | 3 | clicked | API POST:200 |
| 253 | `/admin/compliance` | Add starter rules | 1 | clicked | API POST:200,POST:201 |
| 254 | `/admin/compliance` | Save rule | 1 | clicked | API POST:200,POST:201 |
| 255 | `/admin/compliance` | Save driver rule | 1 | clicked | API POST:200,POST:201 |
| 256 | `/admin/compliance` | Create tasks for expiring papers | 1 | clicked | API POST:200,POST:201 |
| 257 | `/admin/compliance` | Assign owner | 500 | clicked | native prompt; API POST:200 |
| 258 | `/admin/compliance` | Mark done | 500 | clicked | API POST:200,PATCH:200 |
| 259 | `/admin/compliance` | Add starter checklists | 1 | clicked | API POST:200,POST:201 |
| 260 | `/admin/compliance` | Add checklist | 1 | clicked | API POST:200 |
| 261 | `/admin/compliance` | Edit | 1 | clicked | API POST:200 |
| 262 | `/admin/compliance` | Publish new version | 1 | clicked | API POST:200,POST:201 |
| 263 | `/admin/compliance` | Keep for a legal case | 62 | clicked | native prompt; API POST:200,POST:201 |
| 264 | `/admin/compliance` | Which vehicle? | 1 | clicked | API POST:200 |
| 265 | `/admin/compliance` | Record claim | 1 | clicked | API POST:200 |
| 266 | `/admin/features` | Explain Vehicle features — how this catalogue works | 1 | clicked | modal opened; API POST:200 |
| 267 | `/admin/features` | Add feature | 1 | clicked | modal opened; API POST:200 |
| 268 | `/admin/features` | All categories | 1 | clicked | API POST:200 |
| 269 | `/admin/features` | All statuses | 1 | clicked | API POST:200 |
| 270 | `/admin/features` | Edit AC | 1 | clicked | modal opened; API POST:200 |
| 271 | `/admin/features` | Delete AC | 1 | clicked | modal opened; API POST:200 |
| 272 | `/admin/features` | Edit Baby seat | 1 | clicked | modal opened; API POST:200 |
| 273 | `/admin/features` | Delete Baby seat | 1 | clicked | modal opened; API POST:200 |
| 274 | `/admin/features` | Edit Bluetooth | 1 | clicked | modal opened; API POST:200 |
| 275 | `/admin/features` | Delete Bluetooth | 1 | clicked | modal opened; API POST:200 |
| 276 | `/admin/features` | Edit Dashcam | 1 | clicked | modal opened; API POST:200 |
| 277 | `/admin/features` | Delete Dashcam | 1 | clicked | modal opened; API POST:200 |
| 278 | `/admin/features` | Edit GPS | 1 | clicked | modal opened; API POST:200 |
| 279 | `/admin/features` | Delete GPS | 1 | clicked | modal opened; API POST:200 |
| 280 | `/admin/features` | Edit Leather seats | 1 | clicked | modal opened; API POST:200 |
| 281 | `/admin/features` | Delete Leather seats | 1 | clicked | modal opened; API POST:200 |
| 282 | `/admin/features` | Edit Sunroof | 1 | clicked | modal opened; API POST:200 |
| 283 | `/admin/features` | Delete Sunroof | 1 | clicked | modal opened; API POST:200 |
| 284 | `/admin/features` | Edit USB | 1 | clicked | modal opened; API POST:200 |
| 285 | `/admin/features` | Delete USB | 1 | clicked | modal opened; API POST:200 |
| 286 | `/admin/features` | Edit Wheelchair accessible | 1 | clicked | modal opened; API POST:200 |
| 287 | `/admin/features` | Delete Wheelchair accessible | 1 | clicked | modal opened; API POST:200 |
| 288 | `/admin/features` | Edit WiFi | 1 | clicked | modal opened; API POST:200 |
| 289 | `/admin/features` | Delete WiFi | 1 | clicked | modal opened; API POST:200 |
| 290 | `/admin/documents` | Explain Fleet papers — how this register works | 1 | clicked | modal opened; API POST:200 |
| 291 | `/admin/documents` | Add paper | 1 | clicked | modal opened; API POST:200 |
| 292 | `/admin/documents` | All assets | 1 | clicked | API POST:200 |
| 293 | `/admin/documents` | All papers | 1 | clicked | API POST:200 |
| 294 | `/admin/documents` | History for KA-01-EQ-1020 Pollution certificate | 20 | clicked | modal opened; API POST:200 |
| 295 | `/admin/documents` | Edit KA-01-EQ-1020 Pollution certificate | 20 | clicked | modal opened; API POST:200 |
| 296 | `/admin/documents` | Remove KA-01-EQ-1020 Pollution certificate | 20 | clicked | modal opened; API POST:200 |
| 297 | `/admin/documents` | Previous | 1 | disabled | disabled by current state |
| 298 | `/admin/documents` | Next | 1 | clicked | API POST:200 |
| 299 | `/admin/subscriptions` | 📊 Overview & Active Roster 39 | 1 | clicked | API POST:200 |
| 300 | `/admin/subscriptions` | 📋 Subscription Plans 34 | 1 | clicked → /admin/subscriptions/plans | API POST:200 |
| 301 | `/admin/subscriptions` | ➕ Assign CaaS Subscription | 1 | clicked → /admin/subscriptions/assign | API POST:200 |
| 302 | `/admin/subscriptions` | 🔍 Verify QR & Handover | 1 | clicked → /admin/subscriptions/verify | API POST:200 |
| 303 | `/admin/subscriptions` | View Swaps (1) → | 1 | clicked | API POST:200 |
| 304 | `/admin/subscriptions` | View Returns (1) → | 1 | clicked | API POST:200 |
| 305 | `/admin/subscriptions` | All (39) | 1 | clicked | API POST:200 |
| 306 | `/admin/subscriptions` | Swaps 1 | 1 | clicked | API POST:200 |
| 307 | `/admin/subscriptions` | Returns 1 | 1 | clicked | API POST:200 |
| 308 | `/admin/subscriptions` | Payment Due 29 | 1 | clicked | API POST:200 |
| 309 | `/admin/subscriptions` | Active Only | 1 | clicked | API POST:200 |
| 310 | `/admin/subscriptions` | Closed (1) | 1 | clicked | API POST:200 |
| 311 | `/admin/subscriptions` | Click to verify in Handover Scanner | 39 | clicked → /admin/subscriptions/verify | API POST:200 |
| 312 | `/admin/subscriptions` | Click to approve payment immediately | 29 | clicked | API POST:200,POST:201 |
| 313 | `/admin/subscriptions` | Settle pending payment in full (clear-payment) | 29 | clicked | API POST:200,POST:201 |
| 314 | `/admin/subscriptions` | 📁 Dossier | 39 | clicked | API POST:200 |
| 315 | `/admin/subscriptions` | Inspect Returned Car & Settle Deposit | 1 | clicked | API POST:200 |
| 316 | `/admin/subscriptions` | Fulfill Doorstep Vehicle Swap | 1 | clicked | API POST:200 |
| 317 | `/admin/subscriptions/plans` | + Create Plan Tier | 2 | clicked | API POST:200 |
| 318 | `/admin/subscriptions/plans` | 📊 Overview & Active Roster 39 | 1 | clicked → /admin/subscriptions | API POST:200 |
| 319 | `/admin/subscriptions/plans` | 📋 Subscription Plans 34 | 1 | clicked | API POST:200 |
| 320 | `/admin/subscriptions/plans` | ➕ Assign CaaS Subscription | 1 | clicked → /admin/subscriptions/assign | API POST:200 |
| 321 | `/admin/subscriptions/plans` | 🔍 Verify QR & Handover | 1 | clicked → /admin/subscriptions/verify | API POST:200 |
| 322 | `/admin/subscriptions/assign` | 📊 Overview & Active Roster 39 | 1 | clicked → /admin/subscriptions | API POST:200 |
| 323 | `/admin/subscriptions/assign` | 📋 Subscription Plans 34 | 1 | clicked → /admin/subscriptions/plans | API POST:200 |
| 324 | `/admin/subscriptions/assign` | ➕ Assign CaaS Subscription | 1 | clicked | API POST:200 |
| 325 | `/admin/subscriptions/assign` | 🔍 Verify QR & Handover | 1 | clicked → /admin/subscriptions/verify | API POST:200 |
| 326 | `/admin/subscriptions/assign` | Select subscriber profile... | 1 | clicked | API POST:200 |
| 327 | `/admin/subscriptions/assign` | Economy Commuter Smart Pass (₹24,999/mo) — 2000 km/mo | 1 | clicked | API POST:200 |
| 328 | `/admin/subscriptions/assign` | E2E Block Test (TS09P3-VOCHX) — (0 km) | 1 | clicked | API POST:200 |
| 329 | `/admin/subscriptions/assign` | 3 Months Lease Term | 1 | clicked | API POST:200 |
| 330 | `/admin/subscriptions/assign` | 16/12/2026 | 1 | clicked | modal opened; API POST:200 |
| 331 | `/admin/subscriptions/assign` | Cancel | 1 | clicked → /admin/subscriptions | API POST:200 |
| 332 | `/admin/subscriptions/assign` | Confirm & Issue Subscription → | 1 | clicked | API POST:200 |
| 333 | `/admin/subscriptions/verify` | 📊 Overview & Active Roster 39 | 1 | clicked → /admin/subscriptions | API POST:200 |
| 334 | `/admin/subscriptions/verify` | 📋 Subscription Plans 34 | 1 | clicked → /admin/subscriptions/plans | API POST:200 |
| 335 | `/admin/subscriptions/verify` | ➕ Assign CaaS Subscription | 1 | clicked → /admin/subscriptions/assign | API POST:200 |
| 336 | `/admin/subscriptions/verify` | 🔍 Verify QR & Handover | 1 | clicked | API POST:200 |
| 337 | `/admin/subscriptions/verify` | Verify Pass ✓ | 1 | clicked | API POST:200 |
| 338 | `/admin/finance` | Open Revenue Collections Module → | 1 | clicked → /admin/finance/revenue | API POST:200 |
| 339 | `/admin/finance` | Open Driver & Staff Payroll Module → | 1 | clicked → /admin/finance/payroll | API POST:200 |
| 340 | `/admin/finance` | Open Operational Expense Manager → | 1 | clicked → /admin/finance/expenses | API POST:200 |
| 341 | `/admin/finance` | Open Payment Reminders Engine → | 1 | clicked → /admin/finance/reminders | API POST:200 |
| 342 | `/admin/finance/revenue` | 📥 Export CSV Ledger | 1 | clicked | API POST:200 |
| 343 | `/admin/finance/payroll` | Generate payroll | 1 | clicked | API POST:200,POST:201 |
| 344 | `/admin/finance/expenses` | ➕ Record New Operational Expense | 1 | clicked | API POST:200 |
| 345 | `/admin/finance/expenses` | View Expense Details | 189 | clicked | API POST:200 |
| 346 | `/admin/finance/expenses` | Edit Expense Details | 189 | clicked | API POST:200 |
| 347 | `/admin/finance/expenses` | Delete Expense Record | 189 | clicked | native confirm; API POST:200 |
| 348 | `/admin/finance/expenses` | Approve Expense Claim | 4 | clicked | EXPECTED validation — self-approval requires override reason (API 400); native prompt; API POST:200,PATCH:400; non2xx 400 |
| 349 | `/admin/accounting-export` | Build export | 1 | clicked | API POST:200 |
| 350 | `/admin/accounting-export` | Download CSV | 1 | disabled | disabled by current state |
| 351 | `/admin/finance/reminders` | ⚡ Dispatch Batch Reminders (90) | 1 | clicked | API POST:200 |
| 352 | `/admin/finance/reminders` | 💬 WhatsApp | 1 | clicked | API POST:200 |
| 353 | `/admin/finance/reminders` | 📱 SMS Text | 1 | clicked | API POST:200 |
| 354 | `/admin/finance/reminders` | 📧 Email PDF | 1 | clicked | API POST:200 |
| 355 | `/admin/finance/reminders` | 📲 Send WHATSAPP | 90 | clicked | API POST:200 |
| 356 | `/admin/finance/reminders` | 📋 Link | 90 | clicked | API POST:200 |
| 357 | `/admin/payments` | Record collection | 1 | clicked | modal opened; API POST:200 |
| 358 | `/admin/payments` | All statuses | 1 | clicked | API POST:200 |
| 359 | `/admin/payments` | Refund | 10 | clicked | modal opened; API POST:200 |
| 360 | `/admin/payments` | Previous page | 1 | disabled | disabled by current state |
| 361 | `/admin/payments` | Next page | 1 | clicked | API POST:200 |
| 362 | `/admin/reconciliation` | Check this day | 1 | clicked | API POST:200 |
| 363 | `/admin/reconciliation` | Put it right | 59 | clicked | API POST:200,POST:201,POST:201 |
| 364 | `/admin/gst` | Refresh | 1 | clicked | API POST:200 |
| 365 | `/admin/gst` | Download JSON | 1 | clicked | download gstr1-summary-2026-12.json; API POST:200 |
| 366 | `/admin/invoices` | Previous page | 1 | disabled | disabled by current state |
| 367 | `/admin/invoices` | Next page | 1 | clicked | API POST:200 |
| 368 | `/admin/discounts` | New coupon | 1 | clicked | modal opened; API POST:200 |
| 369 | `/admin/discounts` | Toggle WELCOME10 | 5 | clicked | API POST:200,PATCH:200 |
| 370 | `/admin/offers` | New offer | 1 | clicked | modal opened; API POST:200 |
| 371 | `/admin/offers` | Pause | 2 | clicked | FIXED — sends inactive; Pause/Activate regression passes; API POST:200,PATCH:400; non2xx 400 |
| 372 | `/admin/offers` | Activate | 42 | clicked | API POST:200,PATCH:200 |
| 373 | `/admin/promotions` | Percentage (%) | 1 | clicked | API POST:200 |
| 374 | `/admin/promotions` | Email | 1 | clicked | API POST:200 |
| 375 | `/admin/promotions` | WhatsApp HOLD | 1 | clicked | API POST:200 |
| 376 | `/admin/promotions` | Visual | 1 | clicked | API POST:200 |
| 377 | `/admin/promotions` | Live Preview | 1 | clicked | API POST:200 |
| 378 | `/admin/promotions` | HTML | 1 | clicked | API POST:200 |
| 379 | `/admin/promotions` | + Customer Name | 1 | clicked | API POST:200 |
| 380 | `/admin/promotions` | + Promo Code | 1 | clicked | API POST:200 |
| 381 | `/admin/promotions` | + Discount Value | 1 | clicked | API POST:200 |
| 382 | `/admin/promotions` | + Valid Until | 1 | clicked | API POST:200 |
| 383 | `/admin/promotions` | + Booking URL | 1 | clicked | API POST:200 |
| 384 | `/admin/promotions` | Launch Campaign (21 Recipients) | 1 | clicked | API POST:200 |
| 385 | `/admin/promotions` | Refresh | 1 | clicked | API POST:200 |
| 386 | `/admin/rewards` | Look up | 1 | clicked | API POST:200 |
| 387 | `/admin/rewards` | Save rules | 1 | clicked | API POST:200 |
| 388 | `/admin/referrals` | All | 1 | clicked | API POST:200 |
| 389 | `/admin/referrals` | → Rewarded | 2 | clicked | EXPECTED business gate — reward needs completed qualifying booking (API 400); API POST:200,POST:400; non2xx 400 |
| 390 | `/admin/referrals` | → RideCompleted | 2 | clicked | API POST:200,POST:201 |
| 391 | `/admin/referrals` | → Paid | 2 | clicked | API POST:200,POST:201 |
| 392 | `/admin/referrals` | → QualifyingBooking | 2 | clicked | API POST:200,POST:201 |
| 393 | `/admin/referrals` | Save rules | 1 | clicked | API POST:200,PATCH:200 |
| 394 | `/admin/website/blog` | + New post | 1 | clicked | API POST:200 |
| 395 | `/admin/website/blog` | All | 1 | clicked | API POST:200 |
| 396 | `/admin/website/blog` | Published | 1 | clicked | API POST:200 |
| 397 | `/admin/website/blog` | Draft | 1 | clicked | API POST:200 |
| 398 | `/admin/website/blog` | Edit | 3 | clicked | API POST:200 |
| 399 | `/admin/website/blog` | Delete | 3 | clicked | native confirm; API POST:200 |
| 400 | `/admin/website/pricing` | + New plan | 1 | clicked | API POST:200 |
| 401 | `/admin/website/pricing` | Edit | 3 | clicked | API POST:200 |
| 402 | `/admin/website/pricing` | Hide | 3 | clicked | API POST:200,PATCH:200 |
| 403 | `/admin/website/pricing` | Delete | 3 | clicked | native confirm; API POST:200 |
| 404 | `/admin/website/caas` | + New CaaS plan | 1 | clicked | API POST:200 |
| 405 | `/admin/website/caas` | Edit | 3 | clicked | API POST:200 |
| 406 | `/admin/website/caas` | Hide | 3 | clicked | API POST:200,PATCH:200 |
| 407 | `/admin/website/caas` | Delete | 3 | clicked | native confirm; API POST:200 |
| 408 | `/admin/website/newsletter` | Export CSV | 1 | disabled | disabled by current state |
| 409 | `/admin/tenant-support` | ➕ Submit Support Ticket | 1 | clicked | API POST:200 |
| 410 | `/admin/tenant-support` | All Tickets (30) | 1 | clicked | API POST:200 |
| 411 | `/admin/tenant-support` | Open Tickets (30) | 1 | clicked | API POST:200 |
| 412 | `/admin/tenant-support` | Resolved Tickets (0) | 1 | clicked | API POST:200 |
| 413 | `/admin/tenant-support` | Thread 💬 | 30 | clicked | API POST:200 |
| 414 | `/admin/tenant-support` | Cancel ❌ | 30 | clicked | native confirm; API POST:200 |
| 415 | `/admin/tenant-support` | Cannot Delete: Ticket is assigned or has activity | 30 | disabled | disabled by current state |
| 416 | `/admin/platform-offers` | Refresh | 1 | clicked | API POST:200 |
| 417 | `/admin/platform-offers` | Copy code | 4 | clicked | API POST:200 |
| 418 | `/admin/platform-offers` | Use in billing | 4 | clicked → /admin/saas-billing | API POST:200,POST:200,POST:200 |
| 419 | `/admin/pilot-uat` | Print pack | 1 | clicked | API POST:200 |
| 420 | `/admin/pilot-uat` | Refresh | 1 | clicked | API POST:200 |
| 421 | `/admin/pilot-uat` | Owner | 1 | clicked | API POST:200 |
| 422 | `/admin/pilot-uat` | Approved | 1 | clicked | API POST:200 |
| 423 | `/admin/pilot-uat` | Record sign-off | 1 | clicked | API POST:200,POST:201 |
| 424 | `/admin/reports/360` | Asset 360 | 1 | clicked | API POST:200 |
| 425 | `/admin/reports/360` | Operator 360 | 1 | clicked | API POST:200 |
| 426 | `/admin/reports/360` | Choose an asset | 1 | clicked | API POST:200 |
| 427 | `/admin/data-export` | All Time (Full DB) Complete history | 1 | clicked | API POST:200 |
| 428 | `/admin/data-export` | Past 7 Days Last 1 week | 1 | clicked | API POST:200 |
| 429 | `/admin/data-export` | Past 30 Days Last month | 1 | clicked | API POST:200 |
| 430 | `/admin/data-export` | Past 90 Days Last quarter | 1 | clicked | API POST:200 |
| 431 | `/admin/data-export` | Past 6 Months Half year | 1 | clicked | API POST:200 |
| 432 | `/admin/data-export` | Past 1 Year Last 12 months | 1 | clicked | API POST:200 |
| 433 | `/admin/data-export` | Custom Range Specific dates | 1 | clicked | API POST:200 |
| 434 | `/admin/data-export` | Create signed XLSX export | 1 | clicked | API POST:200,POST:201 |
| 435 | `/admin/saas-billing` | Monthly Billing | 1 | clicked | API POST:200,POST:200 |
| 436 | `/admin/saas-billing` | Annual Billing SAVE 20% | 1 | clicked | API POST:200,POST:200,POST:200 |
| 437 | `/admin/saas-billing` | Select Plan | 3 | clicked | API POST:200,POST:200,POST:200 |
| 438 | `/admin/saas-billing` | Selected Plan | 1 | clicked | API POST:200,POST:200 |
| 439 | `/admin/saas-billing` | Apply Code | 1 | disabled | disabled by current state |
| 440 | `/admin/saas-billing` | Pay ₹11,999 & Subscribe Plan | 1 | clicked | API POST:200,POST:200,POST:200 |
| 441 | `/admin/saas-invoices` | Refresh | 1 | clicked | API POST:200 |
| 442 | `/admin/account` | Refresh | 1 | clicked | API POST:200 |
| 443 | `/admin/account` | Demo City Rentals & Mobility | 1 | clicked | API POST:200 |
| 444 | `/admin/account` | Indian rupee (₹) | 1 | clicked | API POST:200 |
| 445 | `/admin/account` | Every month | 1 | clicked | API POST:200 |
| 446 | `/admin/account` | Save billing details | 1 | clicked | API POST:200,PATCH:200 |
| 447 | `/admin/account` | Link existing workspaces | 1 | clicked | API POST:200,POST:201 |
| 448 | `/admin/entitlements` | Refresh | 1 | clicked | API POST:200 |
| 449 | `/admin/entitlements` | Change or upgrade plan | 1 | clicked → /admin/saas-billing | API POST:200,POST:200,POST:200 |
| 450 | `/admin/entitlements` | See available plans | 1 | clicked → /admin/saas-billing | API POST:200,POST:200,POST:200 |
| 451 | `/admin/integrations` | Create access key | 1 | clicked | API POST:200 |
| 452 | `/admin/integrations` | Add connection | 1 | clicked | API POST:200 |
| 453 | `/admin/audit-logs` | Explain History of changes — how it works | 1 | clicked | modal opened; API POST:200 |
| 454 | `/admin/audit-logs` | Export CSV | 1 | clicked | API POST:200 |
| 455 | `/admin/audit-logs` | Download manifest | 1 | clicked | download audit-log.csv; API POST:200 |
| 456 | `/admin/audit-logs` | Run full check | 1 | clicked | API POST:200 |
| 457 | `/admin/audit-logs` | Booking journey created 16/12/2026, 15:25:19 Demo Admin · Booking | 2 | clicked → /admin/audit-logs?entry=6b22600764be721ad38eed28 | API POST:200 |
| 458 | `/admin/audit-logs` | Relay Hub hub disabled 16/12/2026, 15:25:18 Demo Admin · Relay Hub | 1 | clicked → /admin/audit-logs?entry=6b22600664be721ad38eed21 | API POST:200 |
| 459 | `/admin/audit-logs` | Relay Hub hub created 16/12/2026, 15:25:13 Demo Admin · Relay Hub | 1 | clicked → /admin/audit-logs?entry=6b22600164be721ad38eed0d | API POST:200 |
| 460 | `/admin/audit-logs` | NotificationTemplate reset 16/12/2026, 15:24:05 Demo Admin · NotificationTemplate | 1 | clicked → /admin/audit-logs?entry=6b225fbd64be721ad38eecc0 | API POST:200 |
| 461 | `/admin/audit-logs` | NotificationTemplate override saved 16/12/2026, 15:24:05 Demo Admin · NotificationTemplate | 1 | not_found_after_load | dynamic label changed before targeting |
| 462 | `/admin/audit-logs` | Role was removed 16/12/2026, 15:20:03 Demo Admin · Role | 1 | not_found_after_load | dynamic label changed before targeting |
| 463 | `/admin/audit-logs` | Role was updated 16/12/2026, 15:20:01 Demo Admin · Role | 2 | not_found_after_load | dynamic label changed before targeting |
| 464 | `/admin/audit-logs` | Role was created 16/12/2026, 15:20:00 Demo Admin · Role | 1 | not_found_after_load | dynamic label changed before targeting |
| 465 | `/admin/audit-logs` | Branch settings settings were updated 16/12/2026, 15:18:21 Demo Admin · Branch settings | 8 | not_found_after_load | dynamic label changed before targeting |
| 466 | `/admin/audit-logs` | Return handover was approved 16/12/2026, 15:18:06 Arun Booking Specialist · Booking | 1 | not_found_after_load | dynamic label changed before targeting |
| 467 | `/admin/audit-logs` | Booking status changed 16/12/2026, 15:18:06 Arun Booking Specialist · Booking | 1 | not_found_after_load | dynamic label changed before targeting |
| 468 | `/admin/audit-logs` | Booking release 16/12/2026, 15:18:06 Srinivas Accountant · Booking | 1 | not_found_after_load | dynamic label changed before targeting |
| 469 | `/admin/audit-logs` | Return handover was updated 16/12/2026, 15:18:05 Demo Admin · Booking | 1 | not_found_after_load | dynamic label changed before targeting |
| 470 | `/admin/audit-logs` | Booking hold 16/12/2026, 15:18:05 Srinivas Accountant · Booking | 1 | not_found_after_load | dynamic label changed before targeting |
| 471 | `/admin/audit-logs` | Booking status changed 16/12/2026, 15:18:05 Demo Admin · Booking | 4 | not_found_after_load | dynamic label changed before targeting |
| 472 | `/admin/audit-logs` | Payment was recorded 16/12/2026, 15:18:05 Srinivas Accountant · Payment | 2 | clicked → /admin/audit-logs?entry=6b225e5564be721ad38ee942 | API POST:200 |
| 473 | `/admin/audit-logs` | Invoice was created 16/12/2026, 15:17:35 Srinivas Accountant · Invoice | 1 | not_found_after_load | dynamic label changed before targeting |
| 474 | `/admin/audit-logs` | Booking status changed 16/12/2026, 15:17:26 A team member · Booking | 10 | not_found_after_load | dynamic label changed before targeting |
| 475 | `/admin/audit-logs` | Driver was created 16/12/2026, 15:16:26 Kavita Fleet Supervisor · Driver | 1 | not_found_after_load | dynamic label changed before targeting |
| 476 | `/admin/audit-logs` | Payment was recorded 16/12/2026, 15:11:48 Demo Admin · Payment | 2 | not_found_after_load | dynamic label changed before targeting |
| 477 | `/admin/audit-logs` | Driver was created 16/12/2026, 15:11:46 Demo Admin · Driver | 1 | not_found_after_load | dynamic label changed before targeting |
| 478 | `/admin/audit-logs` | Vehicle retired 16/12/2026, 15:11:41 Demo Admin · Vehicle | 1 | not_found_after_load | dynamic label changed before targeting |
| 479 | `/admin/audit-logs` | Booking status changed 16/12/2026, 15:11:21 Ramesh Kumar · Booking | 1 | not_found_after_load | dynamic label changed before targeting |
| 480 | `/admin/audit-logs` | Booking was assigned to a different vehicle 16/12/2026, 15:11:17 Demo Admin · Booking | 1 | not_found_after_load | dynamic label changed before targeting |
| 481 | `/admin/audit-logs` | Booking reconcile payments 16/12/2026, 15:10:54 Srinivas Accountant · Booking | 1 | not_found_after_load | dynamic label changed before targeting |
| 482 | `/admin/audit-logs` | Payment was refunded 16/12/2026, 15:10:54 Srinivas Accountant · Payment | 1 | not_found_after_load | dynamic label changed before targeting |
| 483 | `/admin/audit-logs` | Refund request was approved 16/12/2026, 15:10:53 Srinivas Accountant · Refund request | 1 | not_found_after_load | dynamic label changed before targeting |
| 484 | `/admin/audit-logs` | Previous page | 1 | disabled | disabled by current state |
| 485 | `/admin/audit-logs` | Next page | 1 | clicked → /admin/audit-logs?page=2 | API POST:200 |
| 486 | `/admin/notification-templates` | lead.created in-app Platform default New lead received · crm | 1 | clicked | API POST:200 |
| 487 | `/admin/notification-templates` | lead.created push Platform default New lead received · crm | 1 | clicked | API POST:200 |
| 488 | `/admin/notification-templates` | lead.assigned in-app Platform default Lead assigned to you · crm | 1 | clicked | API POST:200 |
| 489 | `/admin/notification-templates` | lead.assigned push Platform default Lead assigned to you · crm | 1 | clicked | API POST:200 |
| 490 | `/admin/notification-templates` | lead.assigned email Platform default Lead assigned to you · crm | 1 | clicked | API POST:200 |
| 491 | `/admin/notification-templates` | lead.status_changed in-app Platform default Lead status updated · crm | 1 | clicked | API POST:200 |
| 492 | `/admin/notification-templates` | lead.note_added in-app Platform default New note added to lead · crm | 1 | clicked | API POST:200 |
| 493 | `/admin/notification-templates` | lead.followup_completed in-app Platform default Lead follow-up completed · crm | 1 | clicked | API POST:200 |
| 494 | `/admin/notification-templates` | followup.due in-app Platform default Follow-up due · crm | 1 | clicked | API POST:200 |
| 495 | `/admin/notification-templates` | followup.due push Platform default Follow-up due · crm | 1 | clicked | API POST:200 |
| 496 | `/admin/notification-templates` | followup.due email Platform default Follow-up due · crm | 1 | clicked | API POST:200 |
| 497 | `/admin/notification-templates` | review.requested in-app Platform default Review requested · crm | 1 | clicked | API POST:200 |
| 498 | `/admin/notification-templates` | review.requested email Platform default Review requested · crm | 1 | clicked | API POST:200 |
| 499 | `/admin/notification-templates` | review.requested sms Platform default Review requested · crm | 1 | clicked | API POST:200 |
| 500 | `/admin/notification-templates` | marketing.promotional_offer in-app Platform default Special promotional offer · marketing | 1 | clicked | API POST:200 |
| 501 | `/admin/notification-templates` | marketing.promotional_offer email Platform default Special promotional offer · marketing | 1 | clicked | API POST:200 |
| 502 | `/admin/notification-templates` | marketing.promotional_offer sms Platform default Special promotional offer · marketing | 1 | clicked | API POST:200 |
| 503 | `/admin/notification-templates` | marketing.promotional_offer whatsapp Platform default Special promotional offer · marketing | 1 | clicked | API POST:200 |
| 504 | `/admin/notification-templates` | quote.sent in-app Platform default Quote sent · booking | 1 | clicked | API POST:200 |
| 505 | `/admin/notification-templates` | quote.accepted in-app Platform default Quote accepted · booking | 1 | clicked | API POST:200 |
| 506 | `/admin/notification-templates` | booking.created in-app Platform default New booking created · booking | 1 | clicked | API POST:200 |
| 507 | `/admin/notification-templates` | booking.created email Platform default New booking created · booking | 1 | clicked | API POST:200 |
| 508 | `/admin/notification-templates` | booking.created whatsapp Platform default New booking created · booking | 1 | clicked | API POST:200 |
| 509 | `/admin/notification-templates` | booking.confirmed in-app Platform default Booking confirmed · booking | 1 | clicked | API POST:200 |
| 510 | `/admin/notification-templates` | booking.confirmed email Platform default Booking confirmed · booking | 1 | clicked | API POST:200 |
| 511 | `/admin/notification-templates` | booking.confirmed sms Platform default Booking confirmed · booking | 1 | clicked | API POST:200 |
| 512 | `/admin/notification-templates` | booking.confirmed whatsapp Platform default Booking confirmed · booking | 1 | clicked | API POST:200 |
| 513 | `/admin/notification-templates` | booking.cancelled in-app Platform default Booking cancelled · booking | 1 | clicked | API POST:200 |
| 514 | `/admin/notification-templates` | booking.cancelled email Platform default Booking cancelled · booking | 1 | clicked | API POST:200 |
| 515 | `/admin/notification-templates` | booking.cancelled sms Platform default Booking cancelled · booking | 1 | clicked | API POST:200 |
| 516 | `/admin/notification-templates` | booking.cancelled whatsapp Platform default Booking cancelled · booking | 1 | clicked | API POST:200 |
| 517 | `/admin/notification-templates` | booking.status_changed in-app Platform default Booking status updated · booking | 1 | clicked | API POST:200 |
| 518 | `/admin/notification-templates` | booking.no_show in-app Platform default Booking marked No Show · booking | 1 | clicked | API POST:200 |
| 519 | `/admin/notification-templates` | booking.rescheduled in-app Platform default Booking rescheduled · booking | 1 | clicked | API POST:200 |
| 520 | `/admin/notification-templates` | booking.waitlist_offered in-app Platform default Waitlisted slot available · booking | 1 | clicked | API POST:200 |
| 521 | `/admin/notification-templates` | booking.assets_released in-app Platform default Booking assets released · booking | 1 | clicked | API POST:200 |
| 522 | `/admin/notification-templates` | booking.delivery_updated in-app Platform default Doorstep delivery updated · booking | 1 | clicked | API POST:200 |
| 523 | `/admin/notification-templates` | booking.reminder in-app Platform default Upcoming booking reminder · booking | 1 | clicked | API POST:200 |
| 524 | `/admin/notification-templates` | booking.reminder push Platform default Upcoming booking reminder · booking | 1 | clicked | API POST:200 |
| 525 | `/admin/notification-templates` | booking.reminder sms Platform default Upcoming booking reminder · booking | 1 | clicked | API POST:200 |
| 526 | `/admin/notification-templates` | booking.reminder email Platform default Upcoming booking reminder · booking | 1 | clicked | API POST:200 |
| 527 | `/admin/notification-templates` | driver.assigned in-app Platform default Driver assigned · dispatch | 1 | clicked | API POST:200 |
| 528 | `/admin/notification-templates` | driver.assigned push Platform default Driver assigned · dispatch | 1 | clicked | API POST:200 |
| 529 | `/admin/notification-templates` | driver.assigned sms Platform default Driver assigned · dispatch | 1 | clicked | API POST:200 |
| 530 | `/admin/notification-templates` | driver.accepted in-app Platform default Driver accepted the trip · dispatch | 1 | clicked | API POST:200 |
| 531 | `/admin/notification-templates` | driver.arrived in-app Platform default Driver arrived at pickup · dispatch | 1 | clicked | API POST:200 |
| 532 | `/admin/notification-templates` | driver.arrived push Platform default Driver arrived at pickup · dispatch | 1 | clicked | API POST:200 |
| 533 | `/admin/notification-templates` | driver.arrived sms Platform default Driver arrived at pickup · dispatch | 1 | clicked | API POST:200 |
| 534 | `/admin/notification-templates` | ride.started in-app Platform default Ride started · dispatch | 1 | clicked | API POST:200 |
| 535 | `/admin/notification-templates` | ride.completed in-app Platform default Ride completed · dispatch | 1 | clicked | API POST:200 |
| 536 | `/admin/notification-templates` | ride.completed email Platform default Ride completed · dispatch | 1 | clicked | API POST:200 |
| 537 | `/admin/notification-templates` | driver.sos in-app Platform default Driver SOS - immediate action required · dispatch | 1 | clicked | API POST:200 |
| 538 | `/admin/notification-templates` | driver.sos push Platform default Driver SOS - immediate action required · dispatch | 1 | clicked | API POST:200 |
| 539 | `/admin/notification-templates` | driver.sos sms Platform default Driver SOS - immediate action required · dispatch | 1 | clicked | API POST:200 |
| 540 | `/admin/notification-templates` | driver.sos email Platform default Driver SOS - immediate action required · dispatch | 1 | clicked | API POST:200 |
| 541 | `/admin/notification-templates` | relay.leg_assigned in-app Platform default Relay leg assigned · dispatch | 1 | clicked | API POST:200 |
| 542 | `/admin/notification-templates` | relay.leg_assigned push Platform default Relay leg assigned · dispatch | 1 | clicked | API POST:200 |
| 543 | `/admin/notification-templates` | relay.leg_assigned sms Platform default Relay leg assigned · dispatch | 1 | clicked | API POST:200 |
| 544 | `/admin/notification-templates` | relay.leg_started in-app Platform default Relay leg started · dispatch | 1 | clicked | API POST:200 |
| 545 | `/admin/notification-templates` | relay.leg_started push Platform default Relay leg started · dispatch | 1 | clicked | API POST:200 |
| 546 | `/admin/notification-templates` | relay.leg_completed in-app Platform default Relay leg completed · dispatch | 1 | clicked | API POST:200 |
| 547 | `/admin/notification-templates` | relay.leg_completed email Platform default Relay leg completed · dispatch | 1 | clicked | API POST:200 |
| 548 | `/admin/notification-templates` | relay.leg_escalated in-app Platform default Relay leg needs attention · dispatch | 1 | clicked | API POST:200 |
| 549 | `/admin/notification-templates` | relay.leg_escalated push Platform default Relay leg needs attention · dispatch | 1 | clicked | API POST:200 |
| 550 | `/admin/notification-templates` | relay.leg_escalated sms Platform default Relay leg needs attention · dispatch | 1 | clicked | API POST:200 |
| 551 | `/admin/notification-templates` | relay.leg_escalated email Platform default Relay leg needs attention · dispatch | 1 | clicked | API POST:200 |
| 552 | `/admin/notification-templates` | relay.leg_replaced in-app Platform default Relay leg replaced · booking | 1 | clicked | API POST:200 |
| 553 | `/admin/notification-templates` | relay.leg_replaced sms Platform default Relay leg replaced · booking | 1 | clicked | API POST:200 |
| 554 | `/admin/notification-templates` | relay.leg_replaced whatsapp Platform default Relay leg replaced · booking | 1 | clicked | API POST:200 |
| 555 | `/admin/notification-templates` | relay.journey_completed in-app Platform default Relay journey completed · booking | 1 | clicked | API POST:200 |
| 556 | `/admin/notification-templates` | relay.journey_completed email Platform default Relay journey completed · booking | 1 | clicked | API POST:200 |
| 557 | `/admin/notification-templates` | relay.journey_cancelled in-app Platform default Relay journey cancelled · booking | 1 | clicked | API POST:200 |
| 558 | `/admin/notification-templates` | relay.journey_cancelled email Platform default Relay journey cancelled · booking | 1 | clicked | API POST:200 |
| 559 | `/admin/notification-templates` | relay.journey_cancelled sms Platform default Relay journey cancelled · booking | 1 | clicked | API POST:200 |
| 560 | `/admin/notification-templates` | inspection.submitted in-app Platform default Handover submitted for approval · inspection | 1 | clicked | API POST:200 |
| 561 | `/admin/notification-templates` | inspection.submitted push Platform default Handover submitted for approval · inspection | 1 | clicked | API POST:200 |
| 562 | `/admin/notification-templates` | inspection.approved in-app Platform default Handover approved · inspection | 1 | clicked | API POST:200 |
| 563 | `/admin/notification-templates` | inspection.rejected in-app Platform default Handover declined · inspection | 1 | clicked | API POST:200 |
| 564 | `/admin/notification-templates` | inspection.supplemented in-app Platform default Supplemental handover evidence added · inspection | 1 | clicked | API POST:200 |
| 565 | `/admin/notification-templates` | inspection.damage_disputed in-app Platform default Damage claim disputed · inspection | 1 | clicked | API POST:200 |
| 566 | `/admin/notification-templates` | booking.damage.billed in-app Platform default Damage charge billed · inspection | 1 | clicked | API POST:200 |
| 567 | `/admin/notification-templates` | booking.damage.billed email Platform default Damage charge billed · inspection | 1 | clicked | API POST:200 |
| 568 | `/admin/notification-templates` | booking.damage.waived in-app Platform default Damage charge waived · inspection | 1 | clicked | API POST:200 |
| 569 | `/admin/notification-templates` | document.expiring in-app Platform default Document expiring soon · fleet | 1 | clicked | API POST:200 |
| 570 | `/admin/notification-templates` | document.expiring email Platform default Document expiring soon · fleet | 1 | clicked | API POST:200 |
| 571 | `/admin/notification-templates` | document.expiring sms Platform default Document expiring soon · fleet | 1 | clicked | API POST:200 |
| 572 | `/admin/notification-templates` | maintenance.due in-app Platform default Preventive maintenance due · fleet | 1 | clicked | API POST:200 |
| 573 | `/admin/notification-templates` | maintenance.due push Platform default Preventive maintenance due · fleet | 1 | clicked | API POST:200 |
| 574 | `/admin/notification-templates` | maintenance.due email Platform default Preventive maintenance due · fleet | 1 | clicked | API POST:200 |
| 575 | `/admin/notification-templates` | incident.sla_breached in-app Platform default Incident SLA breached · fleet | 1 | clicked | API POST:200 |
| 576 | `/admin/notification-templates` | incident.sla_breached push Platform default Incident SLA breached · fleet | 1 | clicked | API POST:200 |
| 577 | `/admin/notification-templates` | incident.sla_breached sms Platform default Incident SLA breached · fleet | 1 | clicked | API POST:200 |
| 578 | `/admin/notification-templates` | incident.sla_breached email Platform default Incident SLA breached · fleet | 1 | clicked | API POST:200 |
| 579 | `/admin/notification-templates` | payment.received in-app Platform default Payment received · finance | 1 | clicked | API POST:200 |
| 580 | `/admin/notification-templates` | payment.received email Platform default Payment received · finance | 1 | clicked | API POST:200 |
| 581 | `/admin/notification-templates` | payment.received sms Platform default Payment received · finance | 1 | clicked | API POST:200 |
| 582 | `/admin/notification-templates` | invoice.created in-app Platform default Invoice issued · finance | 1 | clicked | API POST:200 |
| 583 | `/admin/notification-templates` | invoice.created email Platform default Invoice issued · finance | 1 | clicked | API POST:200 |
| 584 | `/admin/notification-templates` | invoice.overdue in-app Platform default Invoice overdue · finance | 1 | clicked | API POST:200 |
| 585 | `/admin/notification-templates` | invoice.overdue email Platform default Invoice overdue · finance | 1 | clicked | API POST:200 |
| 586 | `/admin/notification-templates` | invoice.overdue sms Platform default Invoice overdue · finance | 1 | clicked | API POST:200 |
| 587 | `/admin/notification-templates` | booking.deposit.held in-app Platform default Security deposit held · finance | 1 | clicked | API POST:200 |
| 588 | `/admin/notification-templates` | booking.deposit.held email Platform default Security deposit held · finance | 1 | clicked | API POST:200 |
| 589 | `/admin/notification-templates` | refund.requested in-app Platform default Refund requested · finance | 1 | clicked | API POST:200 |
| 590 | `/admin/notification-templates` | refund.approved in-app Platform default Refund approved · finance | 1 | clicked | API POST:200 |
| 591 | `/admin/notification-templates` | refund.approved email Platform default Refund approved · finance | 1 | clicked | API POST:200 |
| 592 | `/admin/notification-templates` | payment.refunded in-app Platform default Refund completed · finance | 1 | clicked | API POST:200 |
| 593 | `/admin/notification-templates` | payment.refunded email Platform default Refund completed · finance | 1 | clicked | API POST:200 |
| 594 | `/admin/notification-templates` | payment.refunded sms Platform default Refund completed · finance | 1 | clicked | API POST:200 |
| 595 | `/admin/notification-templates` | invoice.credit_note in-app Platform default Credit note issued · finance | 1 | clicked | API POST:200 |
| 596 | `/admin/notification-templates` | reward.earned in-app Platform default Reward points earned · finance | 1 | clicked | API POST:200 |
| 597 | `/admin/notification-templates` | reward.expiring in-app Platform default Reward points expiring soon · finance | 1 | clicked | API POST:200 |
| 598 | `/admin/notification-templates` | reward.expiring email Platform default Reward points expiring soon · finance | 1 | clicked | API POST:200 |
| 599 | `/admin/notification-templates` | referral.rewarded in-app Platform default Referral rewarded · finance | 1 | clicked | API POST:200 |
| 600 | `/admin/notification-templates` | contract.signed in-app Platform default Contract signed · contract | 1 | clicked | API POST:200 |
| 601 | `/admin/notification-templates` | contract.signed email Platform default Contract signed · contract | 1 | clicked | API POST:200 |
| 602 | `/admin/notification-templates` | contract.renewal_due in-app Platform default Contract renewal due · contract | 1 | clicked | API POST:200 |
| 603 | `/admin/notification-templates` | contract.renewal_due email Platform default Contract renewal due · contract | 1 | clicked | API POST:200 |
| 604 | `/admin/notification-templates` | subscription.created in-app Platform default CaaS subscription request received · subscription | 1 | clicked | API POST:200 |
| 605 | `/admin/notification-templates` | subscription.created email Platform default CaaS subscription request received · subscription | 1 | clicked | API POST:200 |
| 606 | `/admin/notification-templates` | subscription.assigned in-app Platform default CaaS subscription assigned · subscription | 1 | clicked | API POST:200 |
| 607 | `/admin/notification-templates` | subscription.assigned email Platform default CaaS subscription assigned · subscription | 1 | clicked | API POST:200 |
| 608 | `/admin/notification-templates` | subscription.assigned sms Platform default CaaS subscription assigned · subscription | 1 | clicked | API POST:200 |
| 609 | `/admin/notification-templates` | subscription.handover_completed in-app Platform default CaaS vehicle handover completed · subscription | 1 | clicked | API POST:200 |
| 610 | `/admin/notification-templates` | subscription.handover_completed sms Platform default CaaS vehicle handover completed · subscription | 1 | clicked | API POST:200 |
| 611 | `/admin/notification-templates` | subscription.handover_completed whatsapp Platform default CaaS vehicle handover completed · subscription | 1 | clicked | API POST:200 |
| 612 | `/admin/notification-templates` | subscription.return_requested in-app Platform default CaaS vehicle return requested · subscription | 1 | clicked | API POST:200 |
| 613 | `/admin/notification-templates` | subscription.return_requested email Platform default CaaS vehicle return requested · subscription | 1 | clicked | API POST:200 |
| 614 | `/admin/notification-templates` | subscription.return_processed in-app Platform default CaaS return processed · subscription | 1 | clicked | API POST:200 |
| 615 | `/admin/notification-templates` | subscription.return_processed email Platform default CaaS return processed · subscription | 1 | clicked | API POST:200 |
| 616 | `/admin/notification-templates` | subscription.return_processed sms Platform default CaaS return processed · subscription | 1 | clicked | API POST:200 |
| 617 | `/admin/notification-templates` | subscription.renewal_due in-app Platform default CaaS subscription renewal due · subscription | 1 | clicked | API POST:200 |
| 618 | `/admin/notification-templates` | subscription.renewal_due email Platform default CaaS subscription renewal due · subscription | 1 | clicked | API POST:200 |
| 619 | `/admin/notification-templates` | subscription.renewal_due sms Platform default CaaS subscription renewal due · subscription | 1 | clicked | API POST:200 |
| 620 | `/admin/notification-templates` | subscription.swap_requested in-app Platform default CaaS vehicle swap requested · subscription | 1 | clicked | API POST:200 |
| 621 | `/admin/notification-templates` | subscription.swap_requested push Platform default CaaS vehicle swap requested · subscription | 1 | clicked | API POST:200 |
| 622 | `/admin/notification-templates` | subscription.swap_processed in-app Platform default CaaS vehicle swap processed · subscription | 1 | clicked | API POST:200 |
| 623 | `/admin/notification-templates` | subscription.payment_approved in-app Platform default CaaS payment approved · subscription | 1 | clicked | API POST:200 |
| 624 | `/admin/notification-templates` | subscription.payment_approved email Platform default CaaS payment approved · subscription | 1 | clicked | API POST:200 |
| 625 | `/admin/notification-templates` | subscription.renewed in-app Platform default CaaS subscription renewed · subscription | 1 | clicked | API POST:200 |
| 626 | `/admin/notification-templates` | subscription.renewed email Platform default CaaS subscription renewed · subscription | 1 | clicked | API POST:200 |
| 627 | `/admin/notification-templates` | billing.trial_expiring_soon in-app System Your trial or subscription expires soon · platform | 1 | clicked | API POST:200 |
| 628 | `/admin/notification-templates` | billing.trial_expiring_soon email System Your trial or subscription expires soon · platform | 1 | clicked | API POST:200 |
| 629 | `/admin/notification-templates` | superadmin.broadcast_offer in-app System Special offer from WheelHouse · platform | 1 | clicked | API POST:200 |
| 630 | `/admin/notification-templates` | superadmin.broadcast_offer email System Special offer from WheelHouse · platform | 1 | clicked | API POST:200 |
| 631 | `/admin/notification-templates` | partner.application in-app System New sales partner application · platform | 1 | clicked | API POST:200 |
| 632 | `/admin/notification-templates` | partner.payout_requested in-app Platform default Partner payout requested · finance | 1 | clicked | API POST:200 |
| 633 | `/admin/notification-templates` | partner.payout_approved in-app Platform default Payout request approved · finance | 1 | clicked | API POST:200 |
| 634 | `/admin/notification-templates` | partner.payout_rejected in-app Platform default Payout request declined · finance | 1 | clicked | API POST:200 |
| 635 | `/admin/notification-templates` | partner.commission in-app System Partner commission earned · platform | 1 | clicked | API POST:200 |
| 636 | `/admin/notification-templates` | tenant.created in-app System New tenant created · platform | 1 | clicked | API POST:200 |
| 637 | `/admin/notification-templates` | tenant.created email System New tenant created · platform | 1 | clicked | API POST:200 |
| 638 | `/admin/notification-templates` | support.new_ticket in-app System New support ticket · support | 1 | clicked | API POST:200 |
| 639 | `/admin/notification-templates` | support.ticket_reply in-app System Support ticket reply · support | 1 | clicked | API POST:200 |
| 640 | `/admin/notification-templates` | support.ticket_status_update in-app System Support ticket status updated · support | 1 | clicked | API POST:200 |
| 641 | `/admin/notification-templates` | ticket.created in-app System Support ticket created · support | 1 | clicked | API POST:200 |
| 642 | `/admin/notification-templates` | ticket.comment_added in-app System Support ticket reply · support | 1 | clicked | API POST:200 |
| 643 | `/admin/notification-templates` | ticket.status_changed in-app System Support ticket status updated · support | 1 | clicked | API POST:200 |
| 644 | `/admin/notification-templates` | approval.overdue in-app System Overdue approval · approval | 1 | clicked | API POST:200 |
| 645 | `/admin/notification-templates` | approval.escalated in-app System Escalated approval · approval | 1 | clicked | API POST:200 |
| 646 | `/admin/notification-templates` | approval.digest in-app System Daily approvals digest · approval | 1 | clicked | API POST:200 |
| 647 | `/admin/notification-templates` | manual in-app System Notification · platform | 1 | clicked | API POST:200 |
| 648 | `/admin/notification-templates` | {{summary}} | 1 | clicked | API POST:200 |
| 649 | `/admin/notification-templates` | {{companyName}} | 1 | clicked | API POST:200 |
| 650 | `/admin/notification-templates` | {{customerName}} | 1 | clicked | API POST:200 |
| 651 | `/admin/notification-templates` | {{name}} | 1 | clicked | API POST:200 |
| 652 | `/admin/notification-templates` | {{phone}} | 1 | clicked | API POST:200 |
| 653 | `/admin/notification-templates` | {{email}} | 1 | clicked | API POST:200 |
| 654 | `/admin/notification-templates` | {{amount}} | 1 | clicked | API POST:200 |
| 655 | `/admin/notification-templates` | {{leadId}} | 1 | clicked | API POST:200 |
| 656 | `/admin/notification-templates` | {{leadNumber}} | 1 | clicked | API POST:200 |
| 657 | `/admin/notification-templates` | {{source}} | 1 | clicked | API POST:200 |
| 658 | `/admin/notification-templates` | {{status}} | 1 | clicked | API POST:200 |
| 659 | `/admin/notification-templates` | {{assignedTo}} | 1 | clicked | API POST:200 |
| 660 | `/admin/notification-templates` | {{followupAt}} | 1 | clicked | API POST:200 |
| 661 | `/admin/notification-templates` | Preview | 1 | clicked | API POST:200,POST:201 |
| 662 | `/admin/notification-templates` | Test send to me | 1 | clicked | API POST:200,POST:201 |
| 663 | `/admin/notification-templates` | Create override | 1 | clicked | API POST:200,PUT:200 |
| 664 | `/admin/notification-templates` | Save draft | 1 | clicked | API POST:200,PUT:200 |
| 665 | `/admin/notification-templates` | Version history | 1 | clicked | API POST:200 |
| 666 | `/admin/notification-templates` | Sample variables | 1 | clicked | API POST:200 |
| 667 | `/admin/messaging` | Show password | 4 | clicked | API POST:200 |
| 668 | `/admin/messaging` | Save Email | 1 | clicked | API POST:200,POST:201 |
| 669 | `/admin/messaging` | Verify sender | 3 | disabled | disabled by current state |
| 670 | `/admin/messaging` | Send test | 3 | disabled | disabled by current state |
| 671 | `/admin/messaging` | Save SMS / DLT | 1 | clicked | FIXED — masked fields preserved; save regression returns 201; API POST:200,POST:400; non2xx 400 |
| 672 | `/admin/messaging` | Save WhatsApp | 1 | clicked | API POST:200,POST:201 |
| 673 | `/admin/messaging` | Rotate receipt secret | 1 | clicked | native confirm; API POST:200 |
| 674 | `/admin/messaging` | Enable on this device | 1 | clicked | API POST:200 |
| 675 | `/admin/messaging` | Send test push | 1 | disabled | disabled by current state |
| 676 | `/admin/meta` | Connect with Facebook | 1 | clicked | API POST:200 |
| 677 | `/admin/meta` | Sync leads now | 15 | disabled | disabled by current state |
| 678 | `/admin/meta` | Load forms | 15 | disabled | disabled by current state |
| 679 | `/admin/meta` | Disable | 15 | clicked | native confirm; API POST:200 |
| 680 | `/admin/meta` | Save mapping | 1 | disabled | disabled by current state |
| 681 | `/admin/meta` | Retry | 15 | clicked | API POST:200,POST:201 |
| 682 | `/admin/notification-ops` | Refresh | 1 | clicked | API POST:200 |
| 683 | `/admin/notification-ops` | Prune old rows | 1 | clicked | native confirm; API POST:200 |
| 684 | `/admin/notification-ops` | Retry | 8 | clicked | API POST:200,POST:201 |
| 685 | `/admin/notification-ops` | Apply | 1 | clicked | API POST:200 |
| 686 | `/admin/notification-ops` | Reset | 1 | clicked | API POST:200 |
| 687 | `/admin/notification-ops` | Previous | 1 | disabled | disabled by current state |
| 688 | `/admin/notification-ops` | Next | 1 | clicked | API POST:200 |
| 689 | `/admin/settings` | Company Profile | 1 | clicked | API POST:200 |
| 690 | `/admin/settings` | Billing Defaults | 1 | clicked | API POST:200 |
| 691 | `/admin/settings` | Approvals | 1 | clicked | API POST:200 |
| 692 | `/admin/settings` | Lead Scoring Parameters | 1 | clicked | API POST:200 |
| 693 | `/admin/settings` | Integrations | 1 | clicked | API POST:200 |
| 694 | `/admin/settings` | Save Settings ✓ | 1 | clicked | API POST:200,PATCH:200 |
| 695 | `/admin/settings` | Cars / SUVs | 1 | clicked | API POST:200 |
| 696 | `/admin/settings` | Bikes / Scooters | 1 | clicked | API POST:200 |
| 697 | `/admin/settings` | Autos | 1 | clicked | API POST:200 |
| 698 | `/admin/settings` | Tempo / Traveller | 1 | clicked | API POST:200 |
| 699 | `/admin/settings` | Buses / Coaches | 1 | clicked | API POST:200 |
| 700 | `/admin/settings` | Trucks | 1 | clicked | API POST:200 |
| 701 | `/admin/settings` | Trailers | 1 | clicked | API POST:200 |
| 702 | `/admin/settings` | JCB / Excavators | 1 | clicked | API POST:200 |
| 703 | `/admin/settings` | Cranes | 1 | clicked | API POST:200 |
| 704 | `/admin/settings` | Other equipment | 1 | clicked | API POST:200 |
| 705 | `/admin/settings` | Save fleet profile | 1 | clicked | API POST:200,PATCH:200 |
| 706 | `/admin/branches` | Upgrade SaaS Plan → | 1 | clicked → /admin/saas-billing | API POST:200,POST:200 |
| 707 | `/admin/branches` | + New branch | 1 | clicked | modal opened; API POST:200 |
| 708 | `/admin/branches` | Edit | 4 | clicked | modal opened; API POST:200 |
| 709 | `/admin/branches` | Config | 4 | clicked | modal opened; API POST:200 |
| 710 | `/admin/branches` | Transfer | 4 | clicked | modal opened; API POST:200 |
| 711 | `/admin/branches` | Delete | 3 | clicked | native confirm; API POST:200 |
| 712 | `/admin/feature-flags` | Toggle multiBranch | 1 | clicked | API POST:200,POST:201 |
| 713 | `/admin/feature-flags` | Toggle customerPortal | 1 | clicked | API POST:200,POST:201 |
| 714 | `/admin/feature-flags` | Toggle rewards | 1 | clicked | API POST:200,POST:201 |
| 715 | `/admin/feature-flags` | Toggle referrals | 1 | clicked | API POST:200,POST:201 |
| 716 | `/admin/feature-flags` | Toggle onlinePayments | 1 | clicked | API POST:200,POST:201 |
| 717 | `/admin/feature-flags` | Toggle advancedReports | 1 | clicked | API POST:200,POST:201 |
| 718 | `/admin/outbox` | Try failed updates again | 1 | clicked | API POST:200,POST:201 |
| 719 | `/admin/outbox` | Send waiting updates now | 1 | clicked | API POST:200,POST:201 |
| 720 | `/admin/outbox` | Apply | 1 | clicked | API POST:200 |
| 721 | `/admin/privacy` | Run retention dry-run | 1 | clicked | API POST:200,POST:201 |
| 722 | `/admin/privacy` | Add to queue | 1 | disabled | disabled by current state |
| 723 | `/admin/privacy` | Assign owner | 36 | clicked | native prompt; API POST:200 |
| 724 | `/admin/privacy` | Legal hold | 36 | clicked | API POST:200,PATCH:200 |
| 725 | `/admin/privacy` | Approve deletion | 1 | disabled | disabled by current state |
| 726 | `/admin/team` | Add member | 1 | clicked | modal opened; API POST:200 |
| 727 | `/admin/team` | Edit | 20 | clicked | modal opened; API POST:200 |
| 728 | `/admin/team` | Prev | 1 | disabled | disabled by current state |
| 729 | `/admin/team` | Next | 1 | clicked | API POST:200 |
| 730 | `/admin/roles` | New role | 1 | clicked | modal opened; API POST:200 |
| 731 | `/admin/roles` | Edit | 10 | clicked → /admin/roles/6aff23a6fd2eb1e7b6abaca5 | API POST:200 |
| 732 | `/admin/roles` | Delete | 10 | clicked | modal opened; API POST:200 |
| 733 | `/admin/notifications` | Mark all as read | 1 | clicked | API POST:200 |
| 734 | `/admin/notifications` | Clear read | 1 | clicked | API POST:200 |
| 735 | `/admin/notifications` | All | 1 | clicked | API POST:200 |
| 736 | `/admin/notifications` | Unread 6193 | 1 | not_found_after_load | dynamic label changed before targeting |
| 737 | `/admin/notifications` | Read | 1 | clicked | API POST:200 |
| 738 | `/admin/notifications` | Mark read | 99 | not_found_after_load | dynamic label changed before targeting |
| 739 | `/admin/profile` | 👤 Staff & Hub Profile | 1 | clicked | API POST:200 |
| 740 | `/admin/profile` | ✍️ Master E-Signature | 1 | clicked | API POST:200 |
| 741 | `/admin/profile` | 🔑 Active Role & Permissions | 1 | clicked | API POST:200 |
| 742 | `/admin/profile` | 🔔 Hub Operations Notifications | 1 | clicked | API POST:200 |
| 743 | `/admin/profile` | 🔒 Security & Password | 1 | clicked | API POST:200 |
| 744 | `/admin/profile` | 💾 Save Staff Profile Updates → | 1 | clicked | API POST:200,PATCH:200 |
| 745 | `/admin/bookings/new` | Active Lead | 1 | clicked | API POST:200 |
| 746 | `/admin/bookings/new` | one-way | 1 | clicked | API POST:200 |
| 747 | `/admin/bookings/new` | Customer | 1 | clicked | API POST:200 |
| 748 | `/admin/bookings/new` | Back | 1 | disabled | disabled by current state |
| 749 | `/admin/bookings/new` | Continue | 1 | disabled | disabled by current state |
| 750 | `/admin/quotes/new` | Cancel | 1 | clicked → /admin/quotes | API POST:200 |
| 751 | `/admin/quotes/new` | None (Direct Quotation) | 1 | clicked | API POST:200 |
| 752 | `/admin/quotes/new` | Customer | 1 | clicked | API POST:200 |
| 753 | `/admin/quotes/new` | Executive Sedan (Ciaz, City) | 1 | clicked | API POST:200 |
| 754 | `/admin/quotes/new` | Chauffeur-Driven | 1 | clicked | API POST:200 |
| 755 | `/admin/quotes/new` | Self-Drive Freedom | 1 | clicked | API POST:200 |
| 756 | `/admin/quotes/new` | 17/12/2026 | 2 | clicked | modal opened; API POST:200 |
| 757 | `/admin/quotes/new` | 10 AM | 2 | clicked | API POST:200 |
| 758 | `/admin/quotes/new` | :00 | 2 | clicked | API POST:200 |
| 759 | `/admin/quotes/new` | Standard Rate Estimate | 1 | clicked | API POST:200 |
| 760 | `/admin/quotes/new` | 7 Days (Standard) | 1 | clicked | API POST:200 |
| 761 | `/admin/quotes/new` | Create Quotation | 1 | clicked | API POST:200 |
| 762 | `/admin/driver-console` | Claim food batta | 1 | clicked | modal opened; API POST:200 |
| 763 | `/admin/driver-console` | Claim night halt | 1 | clicked | modal opened; API POST:200 |
| 764 | `/admin/driver-console` | Claim overtime | 1 | clicked | modal opened; API POST:200 |
| 765 | `/admin/driver-console` | Report incident | 1 | clicked | modal opened; API POST:200 |
| 766 | `/admin/driver-console` | 🏁 Duty Completion & Billing Log (KM & Tolls) | 100 | clicked | modal opened; API POST:200 |
| 767 | `/admin/driver-console` | 🔗 Share E-Sign Link | 100 | clicked | API POST:200 |
| 768 | `/admin/driver-console` | ✓ Accept Trip Order | 3 | clicked | API POST:200 |
| 769 | `/admin/driver-console` | Call control | 1 | clicked | API POST:200 |
| 770 | `/admin/driver-console` | Email support | 1 | clicked | API POST:200 |
| 771 | `/admin/fleet` | Explain Vehicles — how this page works | 1 | clicked | API POST:200 |
| 772 | `/admin/fleet` | + Add vehicle | 1 | clicked | API POST:200 |
| 773 | `/admin/fleet` | ALL VEHICLES 34 Everything in this branch | 1 | clicked | API POST:200 |
| 774 | `/admin/fleet` | READY TO RENT 18 Free and bookable now | 1 | clicked | API POST:200 |
| 775 | `/admin/fleet` | ON A TRIP 6 Out with a customer | 1 | clicked | API POST:200 |
| 776 | `/admin/fleet` | IN THE WORKSHOP 0 Being serviced or repaired | 1 | clicked | API POST:200 |
| 777 | `/admin/fleet` | HELD 3 Saved for an upcoming booking | 1 | clicked | API POST:200 |
| 778 | `/admin/fleet` | All vehicles | 1 | clicked | API POST:200 |
| 779 | `/admin/fleet` | Cards | 1 | clicked | API POST:200 |
| 780 | `/admin/fleet` | Table | 1 | clicked | API POST:200 |
| 781 | `/admin/fleet` | Open vehicle | 20 | clicked | API POST:200 |
| 782 | `/admin/fleet` | Edit TS09P3-VOCHX | 20 | clicked | API POST:200 |
| 783 | `/admin/fleet` | Retire TS09P3-VOCHX | 20 | clicked | API POST:200 |
| 784 | `/admin/fleet` | Previous page | 1 | disabled | disabled by current state |
| 785 | `/admin/fleet` | Next page | 1 | clicked | API POST:200 |
| 786 | `/admin/payments-ledger` | Record collection | 1 | clicked | API POST:200 |
| 787 | `/admin/payments-ledger` | All statuses | 1 | clicked | API POST:200 |
| 788 | `/admin/payments-ledger` | Refund | 10 | clicked | API POST:200 |
| 789 | `/admin/payments-ledger` | Previous page | 1 | disabled | disabled by current state |
| 790 | `/admin/payments-ledger` | Next page | 1 | clicked | API POST:200 |
