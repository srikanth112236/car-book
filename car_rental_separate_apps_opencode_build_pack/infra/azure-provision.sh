#!/usr/bin/env bash
set -euo pipefail

# Wheelhouse (car-rental) production provisioning script for Azure Cloud Shell.
# Region: centralindia | Default: 1 replica per Container App (upgrade via env vars).
# Safe to inspect before running; generates strong secrets inside Azure Key Vault.

SUBSCRIPTION_ID="${SUBSCRIPTION_ID:-88012ee9-1305-42dc-9a29-8d2905cb2415}"
RG="${RG:-rg-wheelhouse-prod}"
LOCATION="${LOCATION:-centralindia}"
GITHUB_REPO="${GITHUB_REPO:-srikanth112236/wheelhouse}"
GITHUB_BRANCH="${GITHUB_BRANCH:-main}"

# Subdomains on vedasynk.com (non-colliding with existing api/app/server records)
FRONTEND_DOMAIN="${FRONTEND_DOMAIN:-wheelhouse.vedasynk.com}"
API_DOMAIN="${API_DOMAIN:-wheelhouse-api.vedasynk.com}"
WS_DOMAIN="${WS_DOMAIN:-wheelhouse-ws.vedasynk.com}"

# Naming (globally unique where Azure requires it)
ACR_NAME="${ACR_NAME:-acrwheelhouseprod}"
KV_NAME="${KV_NAME:-kv-wheelhouse-prod}"
ST_NAME="${ST_NAME:-stwheelhouseprod}"
ST_CONTAINER="${ST_CONTAINER:-car-rental-media}"
REDIS_NAME="${REDIS_NAME:-redis-wheelhouse-prod}"
LAW_NAME="${LAW_NAME:-law-wheelhouse-prod}"
APPI_NAME="${APPI_NAME:-appi-wheelhouse-prod}"
VNET_NAME="${VNET_NAME:-vnet-wheelhouse-prod}"
SNET_ACA="${SNET_ACA:-snet-aca}"
SNET_DB="${SNET_DB:-snet-db}"
NSG_DB="${NSG_DB:-nsg-wheelhouse-db}"
MONGO_VM="${MONGO_VM:-vm-wheelhouse-mongo}"
MONGO_SIZE="${MONGO_SIZE:-Standard_B2s}"
MONGO_DATA_DISK_GB="${MONGO_DATA_DISK_GB:-32}"
ACA_ENV="${ACA_ENV:-cae-wheelhouse-prod}"
ACA_API="${ACA_API:-ca-wh-api}"
ACA_WS="${ACA_WS:-ca-wh-ws}"
ACA_WORKER="${ACA_WORKER:-ca-wh-worker}"
SWA_NAME="${SWA_NAME:-swa-wheelhouse-prod}"

# Scaling knobs (start at 1 replica each; change to 2+ anytime via `az containerapp update`)
API_MIN="${API_MIN:-1}"; API_MAX="${API_MAX:-10}"
WS_MIN="${WS_MIN:-1}"; WS_MAX="${WS_MAX:-10}"
WORKER_MIN="${WORKER_MIN:-1}"; WORKER_MAX="${WORKER_MAX:-5}"
REDIS_SKU="${REDIS_SKU:-Basic}"; REDIS_VM_SIZE="${REDIS_VM_SIZE:-C0}"

echo "==> Setting subscription $SUBSCRIPTION_ID"
az account set --subscription "$SUBSCRIPTION_ID"

echo "==> Creating resource group $RG ($LOCATION)"
az group create -n "$RG" -l "$LOCATION" --output none

echo "==> Registering required Azure providers"
for ns in Microsoft.App Microsoft.ContainerRegistry Microsoft.Cache Microsoft.KeyVault Microsoft.Storage Microsoft.OperationalInsights Microsoft.Insights Microsoft.Web; do
  az provider register --namespace "$ns" --output none || true
done

echo "==> Creating VNet + subnets + DB NSG"
az network vnet create -g "$RG" -n "$VNET_NAME" -l "$LOCATION" \
  --address-prefixes 10.20.0.0/16 \
  --subnet-name "$SNET_ACA" --subnet-prefixes 10.20.0.0/23 --output none

az network vnet subnet update -g "$RG" --vnet-name "$VNET_NAME" -n "$SNET_ACA" \
  --delegations Microsoft.App/environments --output none

az network nsg create -g "$RG" -n "$NSG_DB" -l "$LOCATION" --output none
az network nsg rule create -g "$RG" --nsg-name "$NSG_DB" -n allow-mongo-from-aca \
  --priority 100 --direction Inbound --access Allow --protocol Tcp \
  --source-address-prefixes 10.20.0.0/23 --destination-port-ranges 27017 --output none

az network vnet subnet create -g "$RG" --vnet-name "$VNET_NAME" -n "$SNET_DB" \
  --address-prefixes 10.20.2.0/24 --network-security-group "$NSG_DB" --output none

echo "==> Creating MongoDB Community Edition VM ($MONGO_VM, private IP only)"
MONGO_ADMIN_USER="whadmin"
MONGO_APP_USER="whapp"
MONGO_APP_PASS="$(openssl rand -hex 20)"
MONGO_ROOT_PASS="$(openssl rand -hex 20)"

CLOUD_INIT_FILE="$(mktemp)"
cat > "$CLOUD_INIT_FILE" <<EOF
#cloud-config
package_update: true
packages:
  - curl
  - gnupg
  - xfsprogs
runcmd:
  - |
    set -e
    # Mount dedicated data disk (first unpartitioned LUN disk) if present
    DATA_DEV=\$(lsblk -dpno NAME,TYPE | awk '\$2=="disk"{print \$1}' | grep -v -E 'sda|nvme0n1' | head -n1 || true)
    if [ -n "\$DATA_DEV" ]; then
      if ! blkid "\$DATA_DEV"; then mkfs.xfs "\$DATA_DEV"; fi
      mkdir -p /var/lib/mongodb
      grep -q '/var/lib/mongodb' /etc/fstab || echo "\$DATA_DEV /var/lib/mongodb xfs defaults,nofail 0 2" >> /etc/fstab
      mount -a
    fi
    curl -fsSL https://www.mongodb.org/static/pgp/server-8.0.asc | gpg -o /usr/share/keyrings/mongodb-server-8.0.gpg --dearmor
    echo "deb [ arch=amd64,arm64 signed-by=/usr/share/keyrings/mongodb-server-8.0.gpg ] https://repo.mongodb.org/apt/ubuntu noble/mongodb-org/8.0 multiverse" > /etc/apt/sources.list.d/mongodb-org-8.0.list
    apt-get update && apt-get install -y mongodb-org
    chown -R mongodb:mongodb /var/lib/mongodb
    sed -i 's/bindIp: 127.0.0.1/bindIp: 0.0.0.0/' /etc/mongod.conf
    systemctl enable --now mongod
    sleep 5
    mongosh --quiet --eval "db.getSiblingDB('admin').createUser({user:'${MONGO_ADMIN_USER}',pwd:'${MONGO_ROOT_PASS}',roles:[{role:'root',db:'admin'}]}); db.getSiblingDB('car-rental').createUser({user:'${MONGO_APP_USER}',pwd:'${MONGO_APP_PASS}',roles:[{role:'readWrite',db:'car-rental'},{role:'dbAdmin',db:'car-rental'}]})"
    printf '\nsecurity:\n  authorization: enabled\n' >> /etc/mongod.conf
    systemctl restart mongod
EOF

az vm create -g "$RG" -n "$MONGO_VM" -l "$LOCATION" \
  --image Ubuntu2404 --size "$MONGO_SIZE" \
  --vnet-name "$VNET_NAME" --subnet "$SNET_DB" --nsg "$NSG_DB" \
  --public-ip-address "" \
  --admin-username azureuser --generate-ssh-keys \
  --data-disk-sizes-gb "$MONGO_DATA_DISK_GB" \
  --custom-data "$CLOUD_INIT_FILE" --output none
rm -f "$CLOUD_INIT_FILE"

MONGO_PRIVATE_IP="$(az vm show -d -g "$RG" -n "$MONGO_VM" --query privateIps -o tsv)"
MONGODB_URI="mongodb://${MONGO_APP_USER}:${MONGO_APP_PASS}@${MONGO_PRIVATE_IP}:27017/car-rental?authSource=car-rental"
echo "    MongoDB private IP: $MONGO_PRIVATE_IP"

echo "==> Creating ACR ($ACR_NAME)"
az acr create -g "$RG" -n "$ACR_NAME" -l "$LOCATION" --sku Basic --admin-enabled false --output none
ACR_LOGIN_SERVER="$(az acr show -g "$RG" -n "$ACR_NAME" --query loginServer -o tsv)"

echo "==> Creating Storage Account ($ST_NAME) + private container ($ST_CONTAINER)"
az storage account create -g "$RG" -n "$ST_NAME" -l "$LOCATION" \
  --sku Standard_LRS --kind StorageV2 --allow-blob-public-access false --min-tls-version TLS1_2 --output none
ST_CONN="$(az storage account show-connection-string -g "$RG" -n "$ST_NAME" --query connectionString -o tsv)"
az storage container create --name "$ST_CONTAINER" --connection-string "$ST_CONN" --public-access off --output none

echo "==> Creating Azure Cache for Redis ($REDIS_NAME, $REDIS_SKU $REDIS_VM_SIZE)"
az redis create -g "$RG" -n "$REDIS_NAME" -l "$LOCATION" \
  --sku "$REDIS_SKU" --vm-size "$REDIS_VM_SIZE" --minimum-tls-version 1.2 --output none
REDIS_HOST="$(az redis show -g "$RG" -n "$REDIS_NAME" --query hostName -o tsv)"
REDIS_KEY="$(az redis list-keys -g "$RG" -n "$REDIS_NAME" --query primaryKey -o tsv)"
REDIS_URL="rediss://:${REDIS_KEY}@${REDIS_HOST}:6380"

echo "==> Creating Log Analytics + Application Insights"
az monitor log-analytics workspace create -g "$RG" -n "$LAW_NAME" -l "$LOCATION" --output none
LAW_ID="$(az monitor log-analytics workspace show -g "$RG" -n "$LAW_NAME" --query customerId -o tsv)"
LAW_KEY="$(az monitor log-analytics workspace get-shared-keys -g "$RG" -n "$LAW_NAME" --query primarySharedKey -o tsv)"
az extension add --name application-insights --yes >/dev/null 2>&1 || true
APPI_CONN="$(az monitor app-insights component create -g "$RG" -l "$LOCATION" --app "$APPI_NAME" --workspace "$LAW_NAME" --query connectionString -o tsv)"

echo "==> Creating Key Vault ($KV_NAME) and storing generated secrets"
az keyvault create -g "$RG" -n "$KV_NAME" -l "$LOCATION" --enable-rbac-authorization false --output none
az keyvault secret set --vault-name "$KV_NAME" --name "mongodb-uri" --value "$MONGODB_URI" --output none
az keyvault secret set --vault-name "$KV_NAME" --name "mongo-root-password" --value "$MONGO_ROOT_PASS" --output none
az keyvault secret set --vault-name "$KV_NAME" --name "redis-url" --value "$REDIS_URL" --output none
az keyvault secret set --vault-name "$KV_NAME" --name "azure-storage-conn" --value "$ST_CONN" --output none
az keyvault secret set --vault-name "$KV_NAME" --name "appi-conn" --value "$APPI_CONN" --output none
az keyvault secret set --vault-name "$KV_NAME" --name "jwt-access-secret" --value "$(openssl rand -hex 32)" --output none
az keyvault secret set --vault-name "$KV_NAME" --name "jwt-refresh-secret" --value "$(openssl rand -hex 32)" --output none
az keyvault secret set --vault-name "$KV_NAME" --name "field-encryption-key" --value "$(openssl rand -hex 32)" --output none
az keyvault secret set --vault-name "$KV_NAME" --name "media-signing-secret" --value "$(openssl rand -hex 32)" --output none
az keyvault secret set --vault-name "$KV_NAME" --name "public-lead-api-key" --value "$(openssl rand -hex 24)" --output none
az keyvault secret set --vault-name "$KV_NAME" --name "meta-webhook-verify-token" --value "$(openssl rand -hex 24)" --output none

echo "==> Creating Container Apps Environment ($ACA_ENV) in VNet subnet $SNET_ACA"
SNET_ACA_ID="$(az network vnet subnet show -g "$RG" --vnet-name "$VNET_NAME" -n "$SNET_ACA" --query id -o tsv)"
az containerapp env create -g "$RG" -n "$ACA_ENV" -l "$LOCATION" \
  --infrastructure-subnet-resource-id "$SNET_ACA_ID" \
  --logs-workspace-id "$LAW_ID" --logs-workspace-key "$LAW_KEY" --output none

echo "==> Creating Entra ID App + OIDC Federated Credential for GitHub Actions ($GITHUB_REPO)"
APP_DISPLAY="gh-wheelhouse-deploy"
APP_ID="$(az ad app list --display-name "$APP_DISPLAY" --query '[0].appId' -o tsv)"
if [ -z "$APP_ID" ]; then
  APP_ID="$(az ad app create --display-name "$APP_DISPLAY" --query appId -o tsv)"
  az ad sp create --id "$APP_ID" --output none
fi
TENANT_ID="$(az account show --query tenantId -o tsv)"
az role assignment create --assignee "$APP_ID" --role Contributor --scope "/subscriptions/$SUBSCRIPTION_ID/resourceGroups/$RG" --output none || true

az ad app federated-credential create --id "$APP_ID" --parameters "{
  \"name\": \"github-main\",
  \"issuer\": \"https://token.actions.githubusercontent.com\",
  \"subject\": \"repo:${GITHUB_REPO}:ref:refs/heads/${GITHUB_BRANCH}\",
  \"audiences\": [\"api://AzureADTokenExchange\"]
}" --output none || true

echo "==> Creating placeholder Container Apps (updated on first GitHub Actions push)"
PLACEHOLDER_IMG="mcr.microsoft.com/k8se/quickstart:latest"
COMMON_ENV="NODE_ENV=production PORT=4000 WEB_URL=https://${FRONTEND_DOMAIN} CORS_EXTRA_ORIGINS=https://${FRONTEND_DOMAIN},https://vedasynk.com BULLMQ_ENABLED=1 BULLMQ_REQUIRED=1 RIDES_REALTIME_PUBSUB_ENABLED=true STORAGE_PROVIDER=azure STORAGE_REQUIRED=azure AZURE_STORAGE_CONTAINER=${ST_CONTAINER}"

az containerapp create -g "$RG" -n "$ACA_API" --environment "$ACA_ENV" \
  --image "$PLACEHOLDER_IMG" --target-port 4000 --ingress external \
  --cpu 0.5 --memory 1.0Gi --min-replicas "$API_MIN" --max-replicas "$API_MAX" \
  --env-vars $COMMON_ENV RIDES_WORKER_ROLE=api --output none

az containerapp create -g "$RG" -n "$ACA_WS" --environment "$ACA_ENV" \
  --image "$PLACEHOLDER_IMG" --target-port 4000 --ingress external \
  --cpu 0.5 --memory 1.0Gi --min-replicas "$WS_MIN" --max-replicas "$WS_MAX" \
  --env-vars $COMMON_ENV RIDES_WORKER_ROLE=api --output none
az containerapp ingress sticky-sessions set -g "$RG" -n "$ACA_WS" --affinity sticky --output none

az containerapp create -g "$RG" -n "$ACA_WORKER" --environment "$ACA_ENV" \
  --image "$PLACEHOLDER_IMG" \
  --cpu 0.5 --memory 1.0Gi --min-replicas "$WORKER_MIN" --max-replicas "$WORKER_MAX" \
  --env-vars $COMMON_ENV RIDES_WORKER_ROLE=worker --output none

echo "==> Creating Static Web App ($SWA_NAME) in eastasia (closest SWA region to India)"
az staticwebapp create -g "$RG" -n "$SWA_NAME" -l eastasia --sku Free --output none
SWA_HOST="$(az staticwebapp show -g "$RG" -n "$SWA_NAME" --query defaultHostname -o tsv)"
SWA_TOKEN="$(az staticwebapp secrets list -g "$RG" -n "$SWA_NAME" --query properties.apiKey -o tsv)"

API_FQDN="$(az containerapp show -g "$RG" -n "$ACA_API" --query properties.configuration.ingress.fqdn -o tsv)"
WS_FQDN="$(az containerapp show -g "$RG" -n "$ACA_WS" --query properties.configuration.ingress.fqdn -o tsv)"
ACA_VERIFICATION_ID="$(az containerapp env show -g "$RG" -n "$ACA_ENV" --query properties.customDomainConfiguration.customDomainVerificationId -o tsv)"

cat <<SUMMARY

============================================================
WHEELHOUSE AZURE PROVISIONING COMPLETE
============================================================
Resource Group : $RG ($LOCATION)
ACR            : $ACR_LOGIN_SERVER
MongoDB VM     : $MONGO_VM (private IP $MONGO_PRIVATE_IP, URI stored in Key Vault 'mongodb-uri')
Redis          : $REDIS_HOST (URI stored in Key Vault 'redis-url')
Key Vault      : $KV_NAME
Storage        : $ST_NAME / $ST_CONTAINER (private)

GITHUB ACTIONS SECRETS (set on https://github.com/$GITHUB_REPO/settings/secrets/actions):
  AZURE_CLIENT_ID                  = $APP_ID
  AZURE_TENANT_ID                  = $TENANT_ID
  AZURE_SUBSCRIPTION_ID            = $SUBSCRIPTION_ID
  AZURE_STATIC_WEB_APPS_API_TOKEN  = <copy from: az staticwebapp secrets list -g $RG -n $SWA_NAME --query properties.apiKey -o tsv>
  VITE_PUBLIC_API_KEY              = <copy from: az keyvault secret show --vault-name $KV_NAME -n public-lead-api-key --query value -o tsv>

SPACESHIP DNS RECORDS (vedasynk.com):
  CNAME  wheelhouse      -> $SWA_HOST
  CNAME  wheelhouse-api  -> $API_FQDN
  TXT    asuid.wheelhouse-api -> $ACA_VERIFICATION_ID
  CNAME  wheelhouse-ws   -> $WS_FQDN
  TXT    asuid.wheelhouse-ws  -> $ACA_VERIFICATION_ID
============================================================
SUMMARY
