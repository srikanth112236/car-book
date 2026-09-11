# Backend Phase 02 --- Authentication, Staff and RBAC

## Modules

Create:

``` text
auth
users
roles
permissions
```

## Authentication

Implement: - login - logout - refresh - password hashing - password
change - forgot/reset foundation - session/token revocation - login
audit

## User

``` text
companyId
branchIds
name
email
phone
passwordHash
avatar
status
roleIds
lastLoginAt
createdAt
updatedAt
```

## Roles

Roles are configurable.

Permissions use:

``` text
module.action
```

Examples:

``` text
leads.view
leads.create
leads.edit
leads.assign
bookings.view
bookings.create
bookings.cancel
vehicles.manage
drivers.assign
payments.view
payments.refund
reports.export
settings.manage
```

## Authorization

Every protected endpoint checks: - authenticated user - company -
branch - permission - feature flag

## Branch Access

A user can have: - all branches - selected branches - no branch access

When multi-branch is disabled, branch UI is hidden and branch APIs are
unavailable.

## Acceptance

Unauthorized = 401. Forbidden = 403. Cross-company access impossible.
Branch restrictions enforced server-side.
