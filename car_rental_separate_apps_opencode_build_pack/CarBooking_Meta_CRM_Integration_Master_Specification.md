# CarBooking CRM — Meta Ads + Lead Ads + WhatsApp Integration
## Master Architecture & Implementation Specification

**Product:** CarBooking CRM SaaS  
**Platform Owner:** Vedasynk Technologies Private Limited  
**Architecture:** Multi-Tenant SaaS  
**Initial Scope:** Admin-only Meta integration

## 1. Purpose

Allow each customer/company to connect its own Meta Business Portfolio, Facebook Page, Instagram account, Ad Account, Lead Forms, WhatsApp Business Account and phone number.

The CRM must receive Meta leads, resolve the correct company, route new leads to the company's current Default Branch, preserve attribution, support company-owned WhatsApp follow-up, and optionally send downstream conversions through CAPI.

## 2. Core Architecture

Vedasynk owns one dedicated Meta Developer App for the SaaS.

```text
Vedasynk
|
+-- Meta Developer App
+-- Facebook Login for Business
+-- Global Webhooks
+-- App Review / Compliance
+-- Integration Security
|
+-- Company A
|   +-- Meta Business
|   +-- Page
|   +-- Instagram
|   +-- Ad Account
|   +-- Lead Forms
|   +-- WhatsApp
|
+-- Company B
    +-- Own Meta assets
```

Customers manage their own advertising in Meta Ads Manager. The CRM initially does NOT create, edit, pause or manage advertisements.

## 3. Super Admin

Super Admin is the Vedasynk platform administrator.

### Allowed

- Meta Developer App configuration
- App ID / App Secret management through secure infrastructure
- Facebook Login for Business configuration
- OAuth configuration
- Webhook infrastructure
- Business Verification
- App Review
- Platform security
- Integration health
- API health
- Company connection status
- Safe diagnostics
- Audit logs
- Production enablement

### Not Allowed

- Raw customer access tokens
- Customer Meta passwords
- Customer advertising credentials
- Customer ad budget changes
- Customer campaign editing
- Cross-tenant CRM data
- Cross-tenant WhatsApp data

Super Admin does not run customer advertisements.

## 4. Company Admin

Company Admin manages Meta integration for its own company.

### Allowed

- Connect Meta
- Authorize Meta
- Select Business assets
- Select Page
- Select Instagram
- Select Ad Account
- Select Lead Forms
- Connect WhatsApp
- Test connection
- Reconnect
- Disconnect
- View own integration health
- Manage own CRM leads
- Use own company WhatsApp

### Not Allowed

- Change platform Meta App credentials
- Change global webhook secrets
- Change platform OAuth configuration
- View another company's assets or credentials
- Manage another company's Meta account

## 5. Branch Architecture

Meta integration is COMPANY-LEVEL, not branch-level.

Example:

```text
ABC Cars
|
+-- Bangalore ⭐ Default
+-- Hyderabad
+-- Chennai
+-- Mumbai
```

There is one Meta connection and one WhatsApp connection for the company.

The Default Branch controls routing of NEW incoming Meta leads.

Historical leads retain their original branch.

If the Default Branch changes from Bangalore to Hyderabad:

```text
Old leads → remain on original branch
New leads → Hyderabad
```

When deleting/deactivating the current Default Branch, another active Default Branch must be selected first.

If no branch exists, Meta activation is blocked and the Company Admin is instructed to create the first branch.

## 6. Meta Developer App

Create a dedicated Meta Developer App for CarBooking CRM.

Use the current Meta-supported Business application configuration and products.

Potential products:

- Facebook Login for Business
- Graph API
- Marketing API
- Webhooks
- Lead Ads
- WhatsApp Cloud API
- WhatsApp Embedded Signup
- Conversions API

Only request products and permissions actually required.

## 7. Source-of-Truth Rule

Before implementing ANY Meta API, verify the CURRENT official Meta documentation for:

- Graph API version
- Endpoint
- Permission
- App Review requirement
- Authorization mechanism
- Token/credential type
- Token lifetime
- Refresh/reconnection
- Webhook payload
- Webhook subscription
- Rate limits
- WhatsApp policies
- CAPI requirements

If this document conflicts with current official Meta documentation, official Meta documentation wins.

Do not use old tutorials, deprecated endpoints, copied examples, or model-generated assumptions.

## 8. Facebook Login for Business

Company Admin flow:

```text
CRM Settings
→ Integrations
→ Connect Meta
→ Meta Authorization
→ Company Admin logs into Meta
→ Selects authorized assets
→ Authorizes
→ CRM callback
→ Backend validates
→ Connection created
```

Use secure:

- OAuth state
- CSRF protection
- HTTPS
- server-side validation
- short-lived authorization transactions
- authenticated-user/company binding

Never trust a client-provided company_id.

## 9. OAuth Tenant Binding

Create a server-side authorization transaction:

```text
MetaOAuthSession
- id
- company_id
- initiated_by_user_id
- state_hash
- created_at
- expires_at
- status
```

On callback:

1. Validate state.
2. Validate session.
3. Validate expiration.
4. Resolve company from the server-side transaction.
5. Process Meta authorization.
6. Store connection securely.

Never derive tenant identity solely from frontend parameters.

## 10. Permission Matrix

The exact permissions must be verified against current official Meta documentation before coding.

| Capability | Purpose | Required? | App Review? | Verify |
|---|---|---:|---:|---:|
| Facebook Login | Customer authorization | Yes | Verify | YES |
| Page discovery | Discover Pages | Yes | Verify | YES |
| Page metadata/webhook access | Lead/webhook functionality | Potentially | Verify | YES |
| Lead retrieval | Retrieve lead details | Yes | Verify | YES |
| Ads read | Attribution | Optional initially | Verify | YES |
| WhatsApp management | WABA onboarding | If WhatsApp enabled | Verify | YES |
| WhatsApp messaging | Send messages | If WhatsApp enabled | Verify | YES |
| CAPI permissions | Conversion events | Phase 3 | Verify | YES |

Do NOT request advertising-management permissions unless a future feature explicitly requires ad management.

## 11. Token / Credential Matrix

Do not assume one credential type works for every Meta product.

Before implementation, complete:

| Product | Authorization | Credential | Lifetime | Refresh/Reconnect | Storage |
|---|---|---|---|---|---|
| Facebook Login | Verify | Verify | Verify | Verify | Encrypted |
| Pages | Verify | Verify | Verify | Verify | Encrypted |
| Lead Retrieval | Verify | Verify | Verify | Verify | Encrypted |
| Marketing API | Verify | Verify | Verify | Verify | Encrypted |
| WhatsApp | Verify | Verify | Verify | Verify | Encrypted |
| CAPI | Verify | Verify | Verify | Verify | Encrypted |

## 12. Secure Secret Storage

Platform secrets:

```text
META_APP_ID
META_APP_SECRET
META_WEBHOOK_VERIFY_TOKEN
```

Never:

- commit secrets to Git
- expose them in frontend bundles
- return them through APIs
- print them in logs
- store them in plaintext files

Use environment secrets / cloud secret manager / KMS / vault as appropriate.

Customer credentials must be encrypted at rest and associated with the correct company.

Prefer envelope encryption/KMS-backed encryption where available.

Never return raw credentials to the frontend.

Never store sensitive Meta credentials in localStorage.

## 13. MetaConnection

Conceptual model:

```text
MetaConnection
- id
- company_id
- status
- meta_business_id
- authorization_status
- credential_reference
- granted_scopes
- connected_at
- last_health_check
- last_successful_api_call
- last_error
- disconnected_at
```

Prevent unintended duplicate active connections.

## 14. Meta Asset Models

Recommended conceptual entities:

- MetaBusinessAsset
- MetaPage
- MetaInstagramAccount
- MetaAdAccount
- MetaLeadForm
- WhatsAppBusinessAccount
- WhatsAppPhoneNumber

Every tenant-owned asset must contain:

- internal ID
- company_id
- Meta connection ID
- Meta asset ID
- status
- timestamps

Never rely on Meta IDs alone.

## 15. Facebook Page Connection

Company Admin:

```text
Settings
→ Integrations
→ Meta
→ Connect
→ Select Page
→ Validate
→ Save
```

The backend must validate that the Page belongs to the authorized Meta connection.

Never trust a frontend-provided page_id.

## 16. Instagram Connection

Validate current Meta requirements for:

- account eligibility
- Page relationship
- authorization
- permissions
- API availability

Store:

- instagram_account_id
- company_id
- connection_id
- status

## 17. Ad Account Connection

Initial scope is READ-ONLY.

Customer continues managing ads in Meta Ads Manager.

CRM reads only what is needed for attribution.

Hierarchy:

```text
Ad Account
→ Campaign
→ Ad Set
→ Ad
→ Lead Form
→ Lead
```

Do not implement campaign/ad creation, editing, budgets or targeting in the initial scope.

## 18. Lead Forms

Company Admin should select which Lead Forms are connected.

Example:

```text
[✓] Airport Transfer
[✓] Monthly Rental
[ ] Corporate Fleet
[✓] Self Drive
```

Store:

- form_id
- form_name
- page_id
- company_id
- meta_connection_id
- status

Do not automatically import every form unless explicitly configured.

## 19. Lead Ads Webhook

Global endpoint:

```text
POST /webhooks/meta
```

Processing:

```text
Meta
→ Webhook
→ Signature Validation
→ Parse Event
→ Identify Meta Asset
→ MetaConnection
→ company_id
→ Default Branch
→ Deduplicate
→ Lead Retrieval
→ Normalize
→ CRM Lead
→ Attribution
→ Queue Follow-up
```

Use asynchronous processing for long-running API calls where appropriate.

## 20. Webhook Security

Validate current Meta webhook requirements, including signature verification and verification challenge.

Do not trust:

- company_id
- branch_id
- user_id
- arbitrary client fields

Resolve tenant using trusted Meta identifiers and server-side connection mappings.

## 21. Tenant Routing

Primary concept:

```text
Meta Asset/Event ID
→ MetaConnection
→ company_id
→ Current Default Branch
→ CRM Lead
```

Example:

```text
PAGE_A
→ MetaConnection A
→ Company A
→ Default Branch A
→ Lead A
```

Company B must never receive Company A's event.

## 22. Tenant Routing Table

| Meta Identifier | Internal Mapping |
|---|---|
| business_id | MetaBusiness |
| page_id | MetaPage |
| ad_account_id | MetaAdAccount |
| form_id | MetaLeadForm |
| WABA ID | WhatsAppBusinessAccount |
| phone_number_id | WhatsAppPhoneNumber |

All mappings ultimately resolve to company_id.

## 23. Lead Deduplication

Use the appropriate Meta lead identifier, such as leadgen_id where applicable, as an idempotency key.

Conceptual:

```text
MetaLead
- id
- company_id
- leadgen_id
- page_id
- form_id
- received_at
- processed_at
- processing_status
```

Recommended unique constraint:

```text
(company_id, leadgen_id)
```

Never create duplicate CRM leads from webhook retries.

## 24. Webhook Event Log

```text
WebhookEvent
- id
- provider
- event_type
- external_event_id
- company_id
- asset_id
- payload_hash
- received_at
- processing_status
- retry_count
- processed_at
- error_code
- error_message
```

Do not retain sensitive raw payloads indefinitely.

## 25. Lead Retrieval

Flow:

```text
leadgen_id
→ Lead Retrieval API
→ Lead fields
→ Normalize
→ Validate
→ CRM Lead
```

Verify the current official endpoint and API version before implementation.

Never hard-code an old version such as v20.0 without verification.

## 26. CRM Lead

Preserve business data and Meta attribution:

```text
CRMLead
- id
- company_id
- branch_id
- name
- phone
- email
- requirement
- source
- source_provider
- meta_lead_id
- page_id
- form_id
- ad_account_id
- campaign_id
- ad_set_id
- ad_id
- created_at
```

## 27. Lead Attribution

Preserve where available:

- Meta Lead ID
- Page ID
- Instagram ID
- Form ID
- Ad Account ID
- Campaign ID/name
- Ad Set ID/name
- Ad ID/name

Do not assume all fields arrive in one webhook. Use additional approved APIs where required.

## 28. WhatsApp Embedded Signup

Company Admin:

```text
CRM
→ Connect WhatsApp
→ Meta Embedded Signup / current supported onboarding
→ WABA
→ Phone Number
→ Authorization
→ CRM validation
→ Connected
```

Store securely:

- company_id
- WABA ID
- phone_number_id
- credential reference
- status
- webhook status
- health status

Verify current token/authorization behavior from official Meta documentation.

## 29. WhatsApp Tenant Routing

Incoming WhatsApp event:

```text
WABA / phone identifier
→ WhatsAppConnection
→ company_id
→ CRM conversation
```

Never route messages using frontend company_id.

## 30. WhatsApp Outbound Authorization

Before sending:

1. Authenticate CRM user.
2. Resolve user's company.
3. Resolve lead's company.
4. Resolve WhatsApp connection.
5. Confirm WhatsApp connection belongs to same company.
6. Send using server-side credentials.

Cross-tenant sends must return authorization failure.

## 31. WhatsApp Messaging

Support:

- templates
- inbound messages
- outbound messages
- delivery status
- failure status
- conversation history

Follow current Meta WhatsApp policies.

Do not hard-code outdated limits or messaging-window rules.

## 32. WhatsApp Deduplication

Store appropriate external message identifiers.

Example:

```text
external_message_id
company_id
phone_number_id
direction
status
timestamps
```

Use unique constraints to prevent duplicate webhook processing.

## 33. Conversions API

Phase 3:

```text
Meta Ad
→ Lead
→ CRM
→ Qualified Lead
→ Booking
→ Payment
→ Conversion Event
→ Meta
```

Potential events:

- Lead
- Qualified Lead
- Booking
- Purchase

Verify current event names, endpoint, permissions and authorization before coding.

## 34. CAPI Tenant Model

If enabled:

```text
Company A
→ Company A Dataset
→ Company A conversion events

Company B
→ Company B Dataset
→ Company B conversion events
```

Never send Company A events to Company B's Dataset.

## 35. Super Admin UI

```text
Admin
→ Platform Settings
→ Integrations
→ Meta
```

Show:

- App status
- Environment
- OAuth status
- Webhook status
- API health
- App Review status
- Production status
- Last webhook
- Error rate

Never display raw secrets.

## 36. Company Admin UI

```text
Settings
→ Integrations
→ Meta
```

Display:

```text
Meta Ads       [Connect Meta]
WhatsApp       [Connect WhatsApp]
Default Branch [Bangalore ▼]
```

Show:

- Meta status
- Page status
- Instagram status
- Ad Account status
- Lead Forms
- WhatsApp status
- health/error messages

## 37. Connect Meta Screens

1. Connect Meta
2. Meta authorization
3. Asset selection
4. CRM validation
5. Connected assets
6. Lead Form selection
7. Integration test
8. Activate

Never ask Company Admin to paste access tokens or App Secrets.

## 38. Integration Health

Checks:

- credential validity
- API response
- asset accessibility
- webhook status
- WhatsApp status
- last successful API call

Statuses:

- CONNECTED
- WARNING
- ERROR
- REAUTH REQUIRED
- DISCONNECTED

## 39. Disconnect / Reconnect

Disconnect:

1. Mark disconnected.
2. Stop new webhook processing.
3. Revoke/remove authorization where supported.
4. Disable credential use.
5. Preserve historical CRM data where appropriate.
6. Write audit event.

Reconnect:

1. Start supported authorization flow.
2. Validate.
3. Update credential reference.
4. Revalidate assets.
5. Restore webhook subscriptions where required.
6. Mark active.

## 40. Database Tenant Rule

Every tenant-owned table must include company_id.

Examples:

- leads
- bookings
- messages
- MetaConnection
- MetaPage
- MetaAdAccount
- MetaLeadForm
- MetaLead
- WhatsAppConnection
- conversations
- integration logs

Backend must validate both authenticated user's company and resource company.

## 41. RBAC

Minimum roles:

- SUPER_ADMIN
- COMPANY_ADMIN
- SALES_MANAGER
- SALES_AGENT
- DRIVER
- CUSTOMER

Initially only SUPER_ADMIN and COMPANY_ADMIN manage Meta integration.

## 42. Security Rules

MUST:

- HTTPS
- secure cookies
- CSRF protection
- OAuth state
- webhook signature validation
- encrypted credentials
- RBAC
- tenant isolation
- rate limiting
- idempotency
- audit logs
- secure secret management
- input validation
- PII protection

MUST NOT:

- log tokens
- return tokens to frontend
- commit secrets
- trust client company_id
- trust client branch_id
- trust arbitrary asset IDs
- allow cross-tenant access
- store sensitive credentials in localStorage
- expose App Secret

## 43. Audit Logging

Record:

- authorization attempt
- authorization success/failure
- Meta connected/disconnected
- asset connected/disconnected
- WhatsApp connected
- reauthorization
- webhook error
- API error
- configuration change
- Default Branch change
- integration disabled

Never store secrets in audit logs.

## 44. Error Handling

Classify:

```text
AUTHORIZATION_ERROR
TOKEN_EXPIRED
TOKEN_REVOKED
PERMISSION_ERROR
ASSET_NOT_FOUND
WEBHOOK_ERROR
LEAD_RETRIEVAL_ERROR
WHATSAPP_ERROR
RATE_LIMIT
META_API_ERROR
VALIDATION_ERROR
TENANT_MAPPING_ERROR
```

Show user-friendly messages and keep raw provider details out of the UI/logs where sensitive.

## 45. Retry Strategy

Retry only transient failures:

- network errors
- temporary provider errors
- rate limits

Use:

- exponential backoff
- jitter
- retry limits
- dead-letter/failure queue where appropriate

Do not endlessly retry authorization failures.

## 46. API Service Architecture

Centralize Meta communication:

```text
MetaClient

MetaAuthService
MetaBusinessService
MetaPageService
MetaInstagramService
MetaAdAccountService
MetaLeadFormService
MetaLeadService
MetaWebhookService
WhatsAppService
WhatsAppWebhookService
CAPIService
IntegrationHealthService
```

Do not scatter raw Meta API calls throughout the application.

## 47. Frontend / Backend Separation

Frontend:

- start authorization
- display connection state
- select configuration/assets
- display safe diagnostics

Backend:

- OAuth callback
- state validation
- credential storage
- Meta API calls
- webhook processing
- lead retrieval
- WhatsApp messaging
- tenant authorization

Sensitive Meta operations remain server-side.

## 48. Internal API

Conceptual routes:

```text
POST /api/integrations/meta/connect
GET  /api/integrations/meta/callback
GET  /api/integrations/meta/status
GET  /api/integrations/meta/assets
POST /api/integrations/meta/assets/select
POST /api/integrations/meta/test
POST /api/integrations/meta/disconnect
POST /api/integrations/meta/reconnect

GET  /webhooks/meta
POST /webhooks/meta

GET  /webhooks/whatsapp
POST /webhooks/whatsapp
```

Adapt route names to the existing repository. Do not duplicate existing architecture.

## 49. Webhook Processing

1. Receive request.
2. Verify signature.
3. Parse event.
4. Identify event type.
5. Extract trusted Meta identifier.
6. Resolve MetaConnection.
7. Resolve company.
8. Resolve Default Branch where applicable.
9. Check idempotency.
10. Queue processing.
11. Retrieve additional data if required.
12. Normalize.
13. Create/update CRM record.
14. Store attribution.
15. Write logs/audit.
16. Mark success.

## 50. Production Security

Before production verify:

- no token in browser
- no token in localStorage
- no App Secret in frontend
- no secrets in Git
- no secrets in logs
- invalid OAuth state rejected
- invalid webhook signature rejected
- cross-tenant requests rejected
- duplicate webhooks handled
- revoked credentials handled
- expired credentials handled

## 51. Development / Testing

Use Meta's supported development/test environment and test assets where available.

Test:

- authorization
- asset selection
- Page
- Lead Form
- webhook
- lead retrieval
- attribution
- tenant routing
- duplicate events
- branch routing
- WhatsApp
- disconnect
- reconnect

Do not begin with real customer production data.

## 52. App Review

For every requested permission prepare:

- business justification
- exact feature
- user benefit
- screenshots
- screencast
- test account
- test flow
- privacy policy
- data deletion instructions
- production use case

Request only minimum required permissions.

## 53. Production Checklist

```text
Developer App
→ Current configuration verified
→ Business Verification
→ Permissions verified
→ App Review
→ Testing
→ Live Mode
→ Company authorization
→ Asset validation
→ Lead test
→ Webhook test
→ WhatsApp test
→ Tenant-isolation test
→ Monitoring
→ Production
```

## 54. Final API Matrix

Before coding, complete:

| Feature | Official Product | Current API Version | Endpoint | Permission | Authorization | Token | Webhook | IDs |
|---|---|---|---|---|---|---|---|---|

Only fill this from current official Meta documentation.

## 55. Final Token Matrix

| Product | Credential | Owner | Storage | Encryption | Lifetime | Refresh | Revocation |
|---|---|---|---|---|---|---|---|

Do not implement until verified.

## 56. Final Webhook Matrix

| Webhook | Identifier | Tenant Mapping | Signature | Deduplication | Processing |
|---|---|---|---|---|---|

## 57. Final Permission Matrix

| Permission | Product | Feature | Required | App Review | Why |
|---|---|---|---|---|---|

Only request minimum required permissions.

## 58. Implementation Phases

### Phase 0 — Repository Audit

Do not modify code.

Audit:

- authentication
- RBAC
- Company
- Branch
- CRM Lead
- Booking
- existing integrations
- backend
- database
- environment
- API conventions

Deliver an Architecture Report.

### Phase 1 — Meta Foundation

Implement:

- Meta configuration
- Facebook Login for Business
- authorization session
- state/CSRF
- MetaConnection
- secure credential storage
- connection status
- tenant isolation

### Phase 2 — Asset Connection

Implement:

- Business selection
- Page connection
- Instagram where required
- Ad Account
- asset validation
- asset storage

### Phase 3 — Lead Ads

Implement:

- Lead Form selection
- webhook
- signature validation
- tenant routing
- lead retrieval
- deduplication
- Default Branch routing
- CRM Lead
- attribution

### Phase 4 — Attribution

Implement read-only Campaign → Ad Set → Ad → Lead attribution.

No ad management.

### Phase 5 — WhatsApp

Implement:

- Embedded Signup
- WABA
- phone number
- credentials
- webhooks
- inbound messages
- outbound messages
- templates
- message status
- tenant isolation

### Phase 6 — CAPI

Implement:

- Dataset mapping
- authorization
- conversion events
- event IDs
- attribution
- deduplication
- retry handling

### Phase 7 — Production Hardening

Perform:

- security audit
- tenant-isolation audit
- RBAC audit
- API audit
- webhook audit
- credential audit
- dependency audit
- performance/load testing
- failure recovery
- monitoring
- logging review

## 59. AI Coding-Agent Workflow

### Antigravity + Gemini

First perform AUDIT ONLY.

Do not modify repository.

Analyze:

- existing architecture
- Company model
- Branch model
- RBAC
- CRM leads
- bookings
- integrations

Produce an implementation plan.

### Cursor + Grok

Implement approved phases sequentially.

Do not implement the entire Meta system in one uncontrolled operation.

### Second Model Audit

After every major phase, use an independent audit.

Check:

- Meta API correctness
- tenant isolation
- authorization
- credential handling
- webhook security
- database integrity
- RBAC
- error handling
- tests
- production readiness

## 60. Definition of Done

The integration is complete only when:

- Meta authorization works
- customer assets are isolated
- credentials are secure
- Page is connected
- Lead Forms are connected
- webhook works
- signature validation works
- lead retrieval works
- duplicate leads are prevented
- tenant routing works
- Default Branch routing works
- attribution works
- WhatsApp works if enabled
- RBAC works
- audit logs work
- failure recovery works
- production tests pass
- App Review requirements are satisfied
- current Meta documentation is verified
- no secrets are exposed
- cross-tenant security tests pass

## 61. Final Architecture

```text
Vedasynk Platform
        ↓
Meta Developer App
        ↓
Facebook Login for Business
        ↓
Company Authorization
        ↓
Company's Meta Assets
        ↓
Global Webhook
        ↓
MetaConnection
        ↓
company_id
        ↓
Default Branch
        ↓
CRM Lead
        ↓
Company Sales Team
        ↓
Company WhatsApp
        ↓
Booking
        ↓
Optional CAPI
```

The SaaS platform provides the integration.

The customer owns and controls its Meta business assets.

## 62. Final Instruction to Coding Agent

Before modifying code:

**READ THIS ENTIRE DOCUMENT.**

Then inspect the existing repository.

DO NOT immediately implement.

First report:

1. Existing architecture
2. Existing authentication/RBAC
3. Existing Company model
4. Existing Branch model
5. Existing Lead model
6. Existing Booking model
7. Existing integrations
8. Existing webhook infrastructure
9. Existing environment configuration
10. Files that must change
11. Files that should be created
12. Potential conflicts
13. Security risks
14. Missing dependencies
15. Meta documentation items requiring verification

Then produce:

**META IMPLEMENTATION PLAN**

Only after the plan is reviewed/approved should implementation begin.

Never invent Meta API details.

Always verify current official Meta documentation before implementing Meta-specific behavior.
