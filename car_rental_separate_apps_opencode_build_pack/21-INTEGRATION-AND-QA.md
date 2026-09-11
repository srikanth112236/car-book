# Integration, QA and Release

## Integration

Run backend and frontend as separate applications.

Example:

``` text
Backend:
http://localhost:4000

Frontend:
http://localhost:5173
```

Frontend uses:

``` env
VITE_API_URL=http://localhost:4000/api/v1
```

## Test Journey

Verify:

``` text
Website Lead API
→ Lead
→ Assignment
→ Customer
→ Quote
→ Booking
→ Discount
→ Payment
→ Vehicle
→ Driver
→ Ride
→ Invoice
→ Review
→ Reward
→ Referral
→ Customer Portal
```

## Security Tests

Verify: - cross-company access blocked - branch access blocked -
permission bypass blocked - public API cannot read private data - price
cannot be manipulated - reward balance cannot be manipulated - refund
requires permission

## Performance

Check: - paginated lists - indexes - API response times - frontend query
caching - unnecessary requests - WebSocket connection handling

## Release Checklist

Backend: - tests pass - lint passes - typecheck passes - production
build passes - env documented

Frontend: - tests pass - lint passes - typecheck passes - production
build passes - env documented

Deployment: - HTTPS - backups - logs - health checks - rollback
instructions
