// Azure landing zone for the car-booking platform.
// Review names, SKUs and secrets before deploying to a real subscription.
// This template creates the runtime; MongoDB Atlas/Cosmos remains an external
// data service and is supplied through the secure mongoConnectionString param.

targetScope = 'resourceGroup'

@description('Short lowercase prefix used for resource names.')
@minLength(3)
@maxLength(12)
param namePrefix string = 'wheelhouse'

@description('Environment suffix, e.g. prod, staging, uat.')
@minLength(2)
@maxLength(12)
param environment string = 'prod'

@description('Azure region for regional resources.')
param location string = resourceGroup().location

@description('Public web origin used for API CORS and Front Door redirects.')
param webOrigin string

@description('Container image, e.g. myacr.azurecr.io/car-rental-api:2026.11.20.')
param containerImage string

@description('MongoDB Atlas or Cosmos DB Mongo vCore connection string.')
@secure()
param mongoConnectionString string

@secure()
param jwtAccessSecret string

@secure()
param jwtRefreshSecret string

@secure()
param fieldEncryptionKey string

@secure()
param mediaSigningSecret string

@secure()
param publicBookingSecret string

@secure()
param razorpayKeyId string = ''

@secure()
param razorpayKeySecret string = ''

@secure()
param razorpayWebhookSecret string = ''

@secure()
param platformGstin string = ''

@secure()
param platformStateCode string = ''

param minReplicas int = 2
param maxReplicas int = 20
param logRetentionDays int = 30

var suffix = uniqueString(resourceGroup().id)
var logName = toLower('${namePrefix}-${environment}-logs')
var appInsightsName = '${namePrefix}-${environment}-ai'
var keyVaultName = take(toLower('${namePrefix}${environment}kv${suffix}'), 24)
var storageName = take(toLower('${namePrefix}${environment}st${suffix}'), 24)
var redisName = take(toLower('${namePrefix}-${environment}-redis-${suffix}'), 63)
var serviceBusName = take(toLower('${namePrefix}-${environment}-sb-${suffix}'), 50)
var acrName = take(toLower('${namePrefix}${environment}acr${suffix}'), 50)
var identityName = '${namePrefix}-${environment}-id'
var envName = '${namePrefix}-${environment}-env'
var appName = '${namePrefix}-${environment}-api'
var swaName = '${namePrefix}-${environment}-web'
var frontDoorName = '${namePrefix}-${environment}-afd'
var wafName = '${namePrefix}-${environment}-waf'

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2022-10-01' = {
  name: logName
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: logRetentionDays
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: appInsightsName
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logAnalytics.id
    RetentionInDays: logRetentionDays
  }
}

resource keyVault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: keyVaultName
  location: location
  properties: {
    tenantId: tenant().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    enablePurgeProtection: true
    publicNetworkAccess: 'Enabled'
  }
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    allowBlobPublicAccess: false
    supportsHttpsTrafficOnly: true
    minimumTlsVersion: 'TLS1_2'
    accessTier: 'Hot'
  }
}

resource mediaContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: storage
  name: 'media'
  properties: { publicAccess: 'None' }
}

resource contractsContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: storage
  name: 'contracts'
  properties: { publicAccess: 'None' }
}

resource redis 'Microsoft.Cache/redis@2023-08-01' = {
  name: redisName
  location: location
  properties: {
    sku: { name: 'Standard', family: 'C', capacity: 1 }
    enableNonSslPort: false
    minimumTlsVersion: '1.2'
    redisConfiguration: {
      'maxmemory-policy': 'allkeys-lru'
    }
  }
}

resource serviceBus 'Microsoft.ServiceBus/namespaces@2022-10-01-preview' = {
  name: serviceBusName
  location: location
  sku: { name: 'Standard', tier: 'Standard' }
}

resource webhookQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: serviceBus
  name: 'webhooks'
  properties: {
    maxDeliveryCount: 10
    deadLetteringOnMessageExpiration: true
    lockDuration: 'PT5M'
  }
}

resource jobQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: serviceBus
  name: 'jobs'
  properties: {
    maxDeliveryCount: 10
    deadLetteringOnMessageExpiration: true
    lockDuration: 'PT5M'
  }
}

resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: acrName
  location: location
  sku: { name: 'Standard' }
  properties: {
    adminUserEnabled: false
    publicNetworkAccess: 'Enabled'
  }
}

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: identityName
  location: location
}

// Roles used by the API identity to read secrets and media without keys.
resource kvSecretsUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(keyVault.id, identity.id, 'kv-secrets-user')
  scope: keyVault
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '4633458b-17de-408a-b874-0445c86b69e6')
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource blobContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, identity.id, 'blob-contributor')
  scope: storage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'ba92f5b4-2d11-453d-a403-e96b0029c9fe')
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource acrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(acr.id, identity.id, 'acr-pull')
  scope: acr
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '7f951dda-4ed3-4680-a7ca-43fe172d538d')
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource serviceBusOwner 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(serviceBus.id, identity.id, 'servicebus-owner')
  scope: serviceBus
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '090c5cfd-751d-490a-894a-3ce6f1109419')
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource containerEnv 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: envName
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logAnalytics.properties.customerId
        sharedKey: logAnalytics.listKeys().primarySharedKey
      }
    }
    vnetConfiguration: {
      internal: false
    }
  }
}

resource apiApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: appName
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  dependsOn: [acrPull, kvSecretsUser, blobContributor, serviceBusOwner]
  properties: {
    managedEnvironmentId: containerEnv.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 4000
        transport: 'auto'
        allowInsecure: false
        stickySessions: { affinity: 'sticky' }
        corsPolicy: {
          allowedOrigins: [webOrigin]
          allowedMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
          allowedHeaders: ['*']
          exposeHeaders: ['x-correlation-id', 'Content-Disposition']
          maxAge: 600
        }
      }
      secrets: [
        { name: 'mongodb-uri', value: mongoConnectionString }
        { name: 'redis-url', value: 'rediss://:${redis.listKeys().primaryKey}@${redis.properties.hostName}:6380' }
        { name: 'servicebus-connection', value: serviceBus.listKeys().primaryConnectionString }
        { name: 'storage-connection', value: storage.listKeys().keys[0].value }
        { name: 'appinsights-connection', value: appInsights.properties.ConnectionString }
        { name: 'jwt-access-secret', value: jwtAccessSecret }
        { name: 'jwt-refresh-secret', value: jwtRefreshSecret }
        { name: 'field-encryption-key', value: fieldEncryptionKey }
        { name: 'media-signing-secret', value: mediaSigningSecret }
        { name: 'public-booking-secret', value: publicBookingSecret }
        { name: 'razorpay-key-id', value: razorpayKeyId }
        { name: 'razorpay-key-secret', value: razorpayKeySecret }
        { name: 'razorpay-webhook-secret', value: razorpayWebhookSecret }
        { name: 'platform-gstin', value: platformGstin }
        { name: 'platform-state-code', value: platformStateCode }
      ]
    }
    template: {
      containers: [
        {
          name: 'api'
          image: containerImage
          resources: {
            cpu: json('1.0')
            memory: '2Gi'
          }
          env: [
            { name: 'NODE_ENV', value: 'production' }
            { name: 'PORT', value: '4000' }
            { name: 'WEB_URL', value: webOrigin }
            { name: 'MONGODB_URI', secretRef: 'mongodb-uri' }
            { name: 'REDIS_URL', secretRef: 'redis-url' }
            { name: 'REQUIRE_REDIS', value: 'true' }
            { name: 'BULLMQ_ENABLED', value: 'true' }
            { name: 'SERVICE_BUS_CONNECTION_STRING', secretRef: 'servicebus-connection' }
            { name: 'STORAGE_PROVIDER', value: 'azure' }
            { name: 'AZURE_STORAGE_CONNECTION_STRING', secretRef: 'storage-connection' }
            { name: 'AZURE_STORAGE_CONTAINER', value: 'media' }
            { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', secretRef: 'appinsights-connection' }
            { name: 'KEY_VAULT_URI', value: keyVault.properties.vaultUri }
            { name: 'JWT_ACCESS_SECRET', secretRef: 'jwt-access-secret' }
            { name: 'JWT_REFRESH_SECRET', secretRef: 'jwt-refresh-secret' }
            { name: 'FIELD_ENCRYPTION_KEY', secretRef: 'field-encryption-key' }
            { name: 'MEDIA_SIGNING_SECRET', secretRef: 'media-signing-secret' }
            { name: 'PUBLIC_BOOKING_SECRET', secretRef: 'public-booking-secret' }
            { name: 'PAYMENT_PROVIDER', value: 'razorpay' }
            { name: 'RAZORPAY_KEY_ID', secretRef: 'razorpay-key-id' }
            { name: 'RAZORPAY_KEY_SECRET', secretRef: 'razorpay-key-secret' }
            { name: 'RAZORPAY_WEBHOOK_SECRET', secretRef: 'razorpay-webhook-secret' }
            { name: 'PLATFORM_GSTIN', secretRef: 'platform-gstin' }
            { name: 'PLATFORM_STATE_CODE', secretRef: 'platform-state-code' }
            { name: 'PAYMENTS_REQUIRED', value: 'true' }
            { name: 'EMAIL_REQUIRED', value: 'true' }
            { name: 'SMS_REQUIRED', value: 'true' }
            { name: 'PRODUCTION_GATE', value: 'true' }
          ]
          probes: [
            {
              type: 'Readiness'
              httpGet: { path: '/api/v1/health/ready', port: 4000 }
              initialDelaySeconds: 15
              periodSeconds: 10
              failureThreshold: 3
            }
            {
              type: 'Liveness'
              httpGet: { path: '/api/v1/health', port: 4000 }
              initialDelaySeconds: 20
              periodSeconds: 20
              failureThreshold: 3
            }
          ]
        }
      ]
      scale: {
        minReplicas: minReplicas
        maxReplicas: maxReplicas
        rules: [
          {
            name: 'http-concurrency'
            http: { metadata: { concurrentRequests: '50' } }
          }
        ]
      }
    }
  }
}

resource staticWebApp 'Microsoft.Web/staticSites@2022-03-01' = {
  name: swaName
  location: location
  sku: { name: 'Standard', tier: 'Standard' }
  properties: {}
}

resource wafPolicy 'Microsoft.Network/FrontDoorWebApplicationFirewallPolicies@2022-05-01' = {
  name: wafName
  location: 'global'
  properties: {
    policySettings: {
      enabledState: 'Enabled'
      mode: 'Prevention'
    }
    managedRules: {
      managedRuleSets: [
        {
          ruleSetType: 'Microsoft_DefaultRuleSet'
          ruleSetVersion: '2.1'
          ruleSetAction: 'Block'
        }
      ]
    }
  }
}

resource frontDoor 'Microsoft.Cdn/profiles@2023-05-01' = {
  name: frontDoorName
  location: 'global'
  sku: { name: 'Premium_AzureFrontDoor' }
}

resource frontDoorEndpoint 'Microsoft.Cdn/profiles/afdEndpoints@2023-05-01' = {
  parent: frontDoor
  name: '${namePrefix}-${environment}'
  location: 'global'
  properties: { enabledState: 'Enabled' }
}

resource originGroup 'Microsoft.Cdn/profiles/originGroups@2023-05-01' = {
  parent: frontDoor
  name: 'api-origins'
  properties: {
    loadBalancingSettings: { sampleSize: 4, successfulSamplesRequired: 3 }
    healthProbeSettings: {
      probePath: '/api/v1/health'
      probeRequestType: 'GET'
      probeProtocol: 'Https'
      probeIntervalInSeconds: 30
    }
    origins: [
      {
        name: 'container-app'
        properties: {
          hostName: apiApp.properties.configuration.ingress.fqdn
          originHostHeader: apiApp.properties.configuration.ingress.fqdn
          httpPort: 80
          httpsPort: 443
          priority: 1
          weight: 1000
        }
      }
    ]
  }
}

resource apiRoute 'Microsoft.Cdn/profiles/afdEndpoints/routes@2023-05-01' = {
  parent: frontDoorEndpoint
  name: 'api'
  properties: {
    originGroup: { id: originGroup.id }
    supportedProtocols: ['Http', 'Https']
    patternsToMatch: ['/api/*', '/webhook', '/webhook/*']
    forwardingProtocol: 'HttpsOnly'
    linkToDefaultDomain: 'Enabled'
    httpsRedirect: 'Enabled'
  }
}

resource wafAssociation 'Microsoft.Cdn/profiles/securityPolicies@2023-05-01' = {
  parent: frontDoor
  name: 'waf'
  properties: {
    parameters: {
      type: 'WebApplicationFirewall'
      wafPolicy: { id: wafPolicy.id }
      associations: [
        { domains: [{ id: frontDoorEndpoint.id }] }
      ]
    }
  }
}

output apiFqdn string = apiApp.properties.configuration.ingress.fqdn
output frontDoorEndpoint string = frontDoorEndpoint.properties.hostName
output staticWebAppName string = staticWebApp.name
output keyVaultName string = keyVault.name
output storageAccountName string = storage.name
output redisHostName string = redis.properties.hostName
output serviceBusNamespace string = serviceBus.name
output acrLoginServer string = acr.properties.loginServer
output appInsightsName string = appInsights.name
output resourceGroupName string = resourceGroup().name
