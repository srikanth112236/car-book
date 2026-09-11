# Backend Phase 10 --- AI and Website Lead API

## Goal

AI assists the CRM. It never becomes the authority for financial or
permission decisions.

## DeepSeek

Keep model configuration in environment variables:

``` env
DEEPSEEK_API_KEY=
DEEPSEEK_MODEL=deepseek-v4-flash
```

As of September 2026, use the current official DeepSeek model naming
from their API documentation rather than hard-coding a dated model
revision.

## AI Use Cases

Implement optional services for: - lead intent extraction - lead
summarization - structured conversation extraction - suggested sales
response - lead scoring suggestion

## Structured Output

AI output must be validated against a strict schema.

Example:

``` json
{
  "intent": "booking_inquiry",
  "confidence": 0.94,
  "trip": {
    "pickup": "Hyderabad Airport",
    "drop": "Vijayawada",
    "passengers": 4
  },
  "summary": "Customer needs an SUV for airport transfer."
}
```

## Never Allow AI To

-   authorize refunds
-   change permissions
-   directly alter financial records
-   bypass booking availability
-   confirm arbitrary prices
-   grant arbitrary reward points

## Public Lead API

``` text
POST /api/v1/public/leads
```

Optional future:

``` text
POST /api/v1/public/ai/extract-lead
```

## AI Provider Abstraction

Create:

``` text
AiProvider
  └── DeepSeekProvider
```

This allows another model provider later.

## Acceptance

AI failure must not break normal lead creation. AI results are optional
enhancements. Backend validates every AI result.
