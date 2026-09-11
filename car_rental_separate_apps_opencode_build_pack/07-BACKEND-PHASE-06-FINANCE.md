# Backend Phase 06 --- Payments, Invoices, Discounts and Offers

## Payments

Fields:

``` text
paymentNumber
companyId
branchId
bookingId
customerId
amount
currency
method
provider
providerReference
status
paidAt
notes
createdBy
```

Methods: - Cash - UPI - Card - Bank transfer - Online gateway - Other

Statuses: - Pending - Processing - Paid - Failed - Partially Refunded -
Refunded

## Rules

-   Never trust client amount.
-   Recalculate server-side.
-   Use idempotency for payment creation.
-   Never store raw card data.
-   Refund requires permission.
-   Audit financial actions.

## Invoices

Fields:

``` text
invoiceNumber
bookingId
customerId
lineItems
subtotal
discount
tax
total
paid
balance
status
issuedAt
```

Support generation and immutable financial snapshots.

## Discounts

Support: - fixed - percentage - coupon - customer-specific -
vehicle-specific - package-specific - date-specific - minimum amount -
maximum discount - usage limit - per-customer limit

Return eligibility + reason + discount + final total.

## Offers

Separate from discount definitions.

Offer: - title - description - eligibility - discount - dates - status

## Acceptance

Financial calculations are server-owned and auditable.
