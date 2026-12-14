# Azure deployment

This is the Phase D landing zone for the backend. It is intentionally opinionated: Container Apps + Azure Cache for Redis + Blob + Service Bus + Key Vault + App Insights + Front Door/WAF.

## What the template creates

- Log Analytics + Application Insights
- Key Vault (RBAC, soft delete, purge protection)
- Storage account with private `media` and `contracts` containers
- Azure Cache for Redis (TLS only, non-SSL disabled)
- Service Bus namespace with `webhooks` and `jobs` queues
- Azure Container Registry
- User-assigned managed identity + Key Vault/Blob/ACR/Service Bus roles
- Container Apps environment + API app with readiness/liveness probes and HTTP autoscale
- Azure Static Web App for the React frontend
- Front Door Premium + WAF policy + API route

## Before deploying

1. Create a resource group in the target region (prefer Central India or South India for India data residency).
2. Create MongoDB Atlas on Azure (preferred) or Cosmos DB for MongoDB vCore. Put the connection string in `mongoConnectionString`.
   - If using Cosmos vCore, run the compatibility suite first: transactions, unique sparse indexes, aggregation stages, change streams, ObjectId behaviour.
3. Copy `main.parameters.example.json` to `main.parameters.json` and fill every secret. Never commit it.
4. Build and push the backend image to the ACR created by the template (or pre-create ACR and change the resource).
5. Build the frontend and deploy `dist/` to the Static Web App.

## Deploy

```bash
az login
az group create --name rg-wheelhouse-prod --location centralindia
az deployment group create \
  --resource-group rg-wheelhouse-prod \
  --template-file infra/azure/main.bicep \
  --parameters @infra/azure/main.parameters.json
```

Get outputs:

```bash
az deployment group show -g rg-wheelhouse-prod -n main --query properties.outputs
```

## Post-deploy checks

- `GET https://<api-fqdn>/api/v1/health` returns 200.
- `GET https://<api-fqdn>/api/v1/health/ready` returns 200 with Mongo, Redis, storage and provider checks green.
- Container App has at least 2 healthy replicas.
- Redis TLS is enforced; non-SSL port is disabled.
- Blob containers are private; media is served through signed URLs only.
- Front Door WAF is in Prevention mode and the API route resolves.
- App Insights receives requests and dependency traces.
- Set the Front Door/Static Web App custom domain and update `WEB_URL` + `VITE_API_BASE_URL`.

## Important

- Plan prices and invoice templates are commercial data, not infrastructure.
- Rotate the secrets through Key Vault/Container App secret references; do not bake them into images.
- The template does not create MongoDB Atlas. That is deliberate because Atlas lifecycle and backup policy should be owned by the data platform.
- Front Door + Container Apps ingress + WebSockets: keep `transport: auto`; for multi-replica Socket.IO add a Redis adapter or Azure SignalR before enabling aggressive scale.
